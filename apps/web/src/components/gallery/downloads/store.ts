import { DownloadError, requestPage, type DownloadFailure, type QueueDeps } from '@/lib/downloads/urlQueue';
import type { ViewDownloads } from '@/lib/edge/gallery/view';
import { identityComplete } from '@/lib/proofing/parseVisitorInput';

import type { IdentityPort } from '../visitor/identity';

/**
 * The visitor's downloads in the browser (plan p09 D9.9, D9.10, T9.3): outside React, read through
 * `useSyncExternalStore` (like p07's `ProofingStore`). Every request goes through injected deps (tests).
 *
 * - **Single photos**: identify and the PIN first when the view says they are needed; one URL from
 *   `POST /g/<slug>/download`; the file fetched as a `Blob` (a cross-origin `<a download>` ignores names).
 *   Desktop saves it through an object URL. A phone that can share files gets *Save to Photos*: the file
 *   is fetched on the first tap and the share sheet opens from a second, because the first tap's user
 *   activation expires during the fetch.
 * - **A refused request** (401 `NOT_IDENTIFIED`, 403 `IDENTITY_REQUIRED` or `PIN_REQUIRED`) opens the right
 *   dialog and retries once. `GALLERY_LOCKED` or a gallery that is gone reloads the page.
 * - **ZIPs** run in a runner the ZIP panel registers (`registerZipRunner`), at most one at a time, the
 *   rest queued. `startZip`, `retryZip` and `continueZip` are called IN a click handler: they call the
 *   runner's `prepare` synchronously (Chromium's save picker needs the click). A dialog the run needs
 *   pauses it; the visitor's next click (*Continue download*) resumes it from the runner's `resume`.
 */
export type DownloadSize = 'web' | 'full';
/** What a ZIP holds: the whole gallery, one set, or the visitor's own favourites (M2, T9.6). */
export type ZipScope = { kind: 'all' } | { kind: 'set'; setId: string } | { kind: 'favourites' };

export type ZipBase = {
  action: string;
  slug: string;
  size: DownloadSize;
  scope: ZipScope;
  galleryTitle: string;
  sets: { id: string; name: string }[];
};
export type ZipRunResult = { ok: true } | { ok: false; reason: DownloadFailure; message: string; resume: unknown };
export type ZipRunner = {
  /** Called synchronously in the click: opens the save picker (stream) or resolves null (parts). A rejection = the picker was closed. */
  prepare(job: ZipBase & { resume: unknown | null }): Promise<unknown>;
  run(job: ZipBase & { prepared: unknown; resume: unknown | null; signal: AbortSignal; onProgress(progress: unknown): void }): Promise<ZipRunResult>;
};

export type ZipStatus = 'queued' | 'running' | 'paused' | 'failed' | 'done' | 'cancelled';
export type ZipState = { status: ZipStatus; scope: ZipScope; size: DownloadSize; progress: unknown | null; message: string | null };

export type DownloadsSnapshot = {
  /** A single photo in progress: being fetched, or fetched and waiting for the second tap (`share`). */
  single: { photoId: string; size: DownloadSize; status: 'working' | 'share' } | null;
  /** The PIN dialog. */
  pin: { error: string | null; busy: boolean } | null;
  message: string | null;
  zip: ZipState | null;
  /** ZIPs waiting behind the current one. */
  queued: number;
  /** A ZIP runner is registered (the ZIP panel is mounted): the Download all / set buttons show. */
  zipAvailable: boolean;
};

export type DownloadStoreDeps = QueueDeps & {
  reload: () => void;
  uuid: () => string;
  /** Desktop: save the Blob through an object URL. */
  save: (blob: Blob, name: string) => void;
  /** A phone that can share this file (the share sheet: *Save to Photos*), else null. */
  sharer: () => ((file: File) => Promise<void>) | null;
};

const FALLBACK = 'The download did not work. Try again.';
const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/** `ready`: what must be done before the first page is asked (the hearts queued, for favourites). */
type ZipJob = { base: ZipBase; prepared: Promise<unknown>; resume: unknown | null; ready?: Promise<unknown> };

export class DownloadStore {
  private snapshot: DownloadsSnapshot = { single: null, pin: null, message: null, zip: null, queued: 0, zipAvailable: false };
  private readonly listeners = new Set<() => void>();
  /** Set once a PIN was accepted in this page (or the view says this visitor's `mk_` is valid). */
  private pinOk: boolean;
  private pinWaiters: ((ok: boolean) => void)[] = [];
  private shareFile: File | null = null;
  private runner: ZipRunner | null = null;
  private current: { base: ZipBase; resume: unknown | null; controller: AbortController | null } | null = null;
  private queue: ZipJob[] = [];

  constructor(
    private readonly input: {
      slug: string;
      galleryTitle: string;
      sets: { id: string; name: string }[];
      downloads: ViewDownloads;
      identity: IdentityPort | null;
    },
    private readonly deps: DownloadStoreDeps,
  ) {
    this.pinOk = !input.downloads.pin;
  }

  // ── the external store ────────────────────────────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): DownloadsSnapshot => this.snapshot;

  private set(patch: Partial<DownloadsSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch, queued: this.queue.length };
    for (const listener of this.listeners) listener();
  }

  get sizes(): readonly DownloadSize[] {
    return this.input.downloads.sizes;
  }

  /** What a tile's Download and a ZIP use without asking: the original when allowed (open question 3). */
  get defaultSize(): DownloadSize {
    return this.sizes.includes('full') ? 'full' : 'web';
  }

  dismissMessage(): void {
    this.set({ message: null });
  }

  // ── identity and the PIN ──────────────────────────────────────────────────

  /** What identify still needs before a download: nothing, a first answer, or more (D7.23). */
  private identityNeeded(): 'first' | 'more' | null {
    const port = this.input.identity;
    if (!port) return null;
    const me = port.getSnapshot().me;
    if (!me) return 'first';
    return identityComplete(me, port.identifyMode) ? null : 'more';
  }

  /** The dialogs the view says are needed, in order (who you are, then the PIN); false if one is cancelled. */
  private async gate(): Promise<boolean> {
    const need = this.identityNeeded();
    if (need && !(await this.askIdentity(need))) return false;
    if (!this.pinOk && !(await this.askPin())) return false;
    return true;
  }

  private askIdentity(kind: 'first' | 'more'): Promise<boolean> {
    return this.input.identity ? this.input.identity.askIdentity(kind) : Promise.resolve(false);
  }

  private askPin(): Promise<boolean> {
    return new Promise((resolve) => {
      this.pinWaiters.push(resolve);
      this.set({ pin: { error: null, busy: false } });
    });
  }

  private answerPin(ok: boolean): void {
    const waiters = this.pinWaiters;
    this.pinWaiters = [];
    this.set({ pin: null });
    for (const resolve of waiters) resolve(ok);
  }

  /** The PIN dialog's answer: `POST /api/g/<slug>/downloads/pin` sets the `mk_` cookie. */
  async submitPin(pin: string): Promise<void> {
    if (!this.snapshot.pin || this.snapshot.pin.busy) return;
    this.set({ pin: { error: null, busy: true } });
    let res: Response;
    try {
      res = await this.deps.fetch(`/api/g/${encodeURIComponent(this.input.slug)}/downloads/pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
        credentials: 'same-origin',
      });
    } catch {
      this.set({ pin: { error: 'You seem to be offline. Try again.', busy: false } });
      return;
    }
    const body = (await res.json().catch(() => ({}))) as { errorCode?: string; details?: { message?: string } };
    if (res.status === 200 || body.errorCode === 'PIN_NOT_SET') {
      this.pinOk = true;
      this.answerPin(true);
      return;
    }
    if (res.status === 401 && body.errorCode === 'GALLERY_LOCKED') {
      this.deps.reload();
      return;
    }
    if (res.status === 401 && body.errorCode === 'NOT_IDENTIFIED') {
      // The visitor cookie is gone: ask who they are, then the PIN again.
      this.answerPin(false);
      return;
    }
    this.set({ pin: { error: body.details?.message ?? FALLBACK, busy: false } });
  }

  cancelPin(): void {
    this.answerPin(false);
  }

  /** A refusal the visitor can answer: who you are, or the PIN. */
  private async answerRefusal(reason: DownloadFailure): Promise<boolean> {
    if (reason === 'identify') return this.askIdentity('first');
    if (reason === 'identify-more') return this.askIdentity('more');
    if (reason === 'pin') {
      this.pinOk = false;
      return this.askPin();
    }
    return false;
  }

  private static answerable(reason: DownloadFailure): boolean {
    return reason === 'identify' || reason === 'identify-more' || reason === 'pin';
  }

  // ── a single photo ────────────────────────────────────────────────────────

  /** Download one photo (the lightbox, a tile). On a phone that can share files, the second tap shares it. */
  async downloadPhoto(photoId: string, size: DownloadSize = this.defaultSize): Promise<void> {
    if (this.snapshot.single || !this.sizes.includes(size)) return;
    this.shareFile = null;
    this.set({ single: { photoId, size, status: 'working' }, message: null });
    try {
      if (!(await this.gate())) return this.set({ single: null });
      const action = this.deps.uuid();
      const input = { slug: this.input.slug, action, size, scope: { kind: 'single' as const, photoIds: [photoId] } };
      let page;
      try {
        page = await requestPage(this.deps, input, { cursor: null, chunk: 0 });
      } catch (e) {
        if (!(e instanceof DownloadError) || !DownloadStore.answerable(e.reason)) throw e;
        if (!(await this.answerRefusal(e.reason))) return this.set({ single: null });
        page = await requestPage(this.deps, input, { cursor: null, chunk: 0 });
      }
      const file = page.files[0];
      if (!file) return this.set({ single: null, message: 'This photo is no longer in the gallery.' });
      const blob = await this.fetchFile(file.url);
      const share = this.deps.sharer();
      const asFile = new File([blob], file.name, { type: blob.type });
      if (share) {
        this.shareFile = asFile;
        this.set({ single: { photoId, size, status: 'share' } });
      } else {
        this.deps.save(blob, file.name);
        this.set({ single: null });
      }
    } catch (e) {
      this.set({ single: null, message: this.failureMessage(e) });
    }
  }

  /** The second tap on a phone: the share sheet (*Save to Photos*). */
  async sharePhoto(): Promise<void> {
    const file = this.shareFile;
    const share = this.deps.sharer();
    if (!file || !share) return;
    this.shareFile = null;
    this.set({ single: null });
    try {
      await share(file);
    } catch (e) {
      // Closing the sheet is not a failure.
      if (!isAbort(e)) this.set({ message: 'The photo could not be shared. Try again.' });
    }
  }

  cancelShare(): void {
    this.shareFile = null;
    this.set({ single: null });
  }

  private async fetchFile(url: string): Promise<Blob> {
    let res: Response;
    try {
      res = await this.deps.fetch(url, { credentials: 'omit' });
    } catch {
      throw new DownloadError('network', 'You seem to be offline. Try again.');
    }
    if (!res.ok) throw new DownloadError('file', 'The photo could not be downloaded. Try again.');
    return res.blob();
  }

  private failureMessage(e: unknown): string {
    if (e instanceof DownloadError) {
      if (e.reason === 'locked' || e.reason === 'gone') {
        this.deps.reload();
        return e.message;
      }
      if (e.reason === 'rate-limited') return 'Too many downloads at once. Try again in a little while.';
      if (e.reason === 'not-allowed') return 'Downloads are not available here.';
      return e.message || FALLBACK;
    }
    return FALLBACK;
  }

  // ── ZIPs (the runner is the ZIP panel's) ──────────────────────────────────

  registerZipRunner(runner: ZipRunner): () => void {
    this.runner = runner;
    this.set({ zipAvailable: true });
    return () => {
      if (this.runner === runner) {
        this.runner = null;
        this.set({ zipAvailable: false });
      }
    };
  }

  private baseOf(scope: ZipScope, size: DownloadSize): ZipBase {
    return { action: this.deps.uuid(), slug: this.input.slug, size, scope, galleryTitle: this.input.galleryTitle, sets: this.input.sets };
  }

  private busyZip(): boolean {
    const status = this.snapshot.zip?.status;
    return status === 'running' || status === 'queued' || status === 'paused';
  }

  /**
   * *Download all* / *Download set* / *Download my favourites*: call it IN the click handler. `ready` is
   * awaited before the run (never before `prepare`): *Download my favourites* passes the proofing
   * queue's flush, so a heart given a moment ago is in the ZIP.
   */
  startZip(request: { scope: ZipScope; size?: DownloadSize; ready?: Promise<unknown> }): void {
    const runner = this.runner;
    const size = request.size ?? this.defaultSize;
    if (!runner || !this.sizes.includes(size)) return;
    const base = this.baseOf(request.scope, size);
    if (this.busyZip()) {
      // Behind the current one; its picker opens now, while the click lasts.
      this.queue.push({ base, prepared: runner.prepare({ ...base, resume: null }), resume: null, ready: request.ready });
      this.set({});
      return;
    }
    if (this.identityNeeded() || !this.pinOk) {
      // The dialogs first; their round trip spends the click, so the visitor continues with another.
      this.current = { base, resume: null, controller: null };
      this.set({ zip: { status: 'paused', scope: base.scope, size, progress: null, message: null } });
      void this.gate().then((ok) => {
        if (this.current?.base !== base) return;
        if (!ok) this.finish('cancelled', null);
      });
      return;
    }
    void this.runJob({ base, prepared: runner.prepare({ ...base, resume: null }), resume: null, ready: request.ready });
  }

  /** *Continue download* after a dialog: call it IN the click handler. */
  continueZip(): void {
    if (this.snapshot.zip?.status !== 'paused') return;
    this.resumeCurrent();
  }

  /** *Retry* after a failure: call it IN the click handler. */
  retryZip(): void {
    if (this.snapshot.zip?.status !== 'failed') return;
    this.resumeCurrent();
  }

  private resumeCurrent(): void {
    const runner = this.runner;
    const current = this.current;
    if (!runner || !current) return;
    void this.runJob({ base: current.base, prepared: runner.prepare({ ...current.base, resume: current.resume }), resume: current.resume });
  }

  cancelZip(): void {
    const current = this.current;
    if (!current) return;
    if (current.controller) current.controller.abort();
    else this.finish('cancelled', null);
  }

  /** Dismiss a finished, failed or cancelled ZIP; the next queued one starts. */
  clearZip(): void {
    if (this.busyZip() && this.snapshot.zip?.status !== 'paused') return;
    this.current = null;
    this.set({ zip: null });
    this.next();
  }

  private finish(status: 'done' | 'cancelled' | 'failed', message: string | null): void {
    const zip = this.snapshot.zip;
    if (this.current) this.current.controller = null;
    this.set({ zip: zip ? { ...zip, status, message } : null });
    if (status !== 'failed') this.next();
  }

  private next(): void {
    if (this.busyZip()) return;
    const job = this.queue.shift();
    this.set({});
    if (job) void this.runJob(job);
  }

  private async runJob(job: ZipJob): Promise<void> {
    const runner = this.runner;
    if (!runner) return;
    const controller = new AbortController();
    this.current = { base: job.base, resume: job.resume, controller };
    this.set({ zip: { status: 'running', scope: job.base.scope, size: job.base.size, progress: this.snapshot.zip?.progress ?? null, message: null } });
    let prepared: unknown;
    try {
      prepared = await job.prepared;
    } catch {
      return this.finish('cancelled', null);
    }
    // A failed flush is not a reason to stop: the ZIP holds what the server has.
    if (job.ready) await job.ready.catch(() => undefined);
    let result: ZipRunResult;
    try {
      result = await runner.run({
        ...job.base,
        prepared,
        resume: job.resume,
        signal: controller.signal,
        onProgress: (progress) => {
          const zip = this.snapshot.zip;
          if (zip && this.current?.controller === controller) this.set({ zip: { ...zip, progress } });
        },
      });
    } catch (e) {
      return this.finish(isAbort(e) || controller.signal.aborted ? 'cancelled' : 'failed', isAbort(e) || controller.signal.aborted ? null : FALLBACK);
    }
    if (result.ok) return this.finish('done', null);
    if (controller.signal.aborted) return this.finish('cancelled', null);
    this.current = { base: job.base, resume: result.resume, controller: null };
    if (result.reason === 'locked' || result.reason === 'gone') {
      this.deps.reload();
      return this.finish('failed', result.message);
    }
    if (DownloadStore.answerable(result.reason)) {
      const zip = this.snapshot.zip;
      this.set({ zip: zip ? { ...zip, status: 'paused', message: null } : null });
      if (!(await this.answerRefusal(result.reason))) this.finish('failed', 'The download stopped. Try again to continue it.');
      return;
    }
    this.finish('failed', result.message || FALLBACK);
  }
}
