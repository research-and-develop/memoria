import type { ProofOp, Verdict } from '@/lib/edge/gallery/proofOps';
import type { ViewProofing } from '@/lib/edge/gallery/view';
import { identityComplete } from '@/lib/proofing/parseVisitorInput';
import type { RetouchKind } from '@/lib/proofing/retouch';
import type { VisitorState } from '@/lib/proofing/state';

import type { IdentifyInput, IdentifyResult, IdentityPort } from '../visitor/identity';
import type { ThreadNote } from './NotesThread';

import { FLUSH_DELAY_MS, FLUSH_MAX_OPS, RETRY_DELAYS_MS, enqueue, opKey, requeue, takeBatch, type Queue } from './queue';

/**
 * The visitor's proofing in the browser (plan p07 D7.6, D7.20): outside React, read through
 * `useSyncExternalStore` (like Phase 5's uploader store). Hearts are optimistic: a click changes the
 * screen at once and queues an op; the queue flushes to `POST /g/<slug>/proof` 800 ms after the last
 * change, at 50 queued changes, when the page is hidden (`keepalive`) and before a submit. A refused op
 * rolls back with one message per reason; a failed flush keeps the optimistic state and retries after
 * 1, 5 and 15 s, then says so. Every request goes through the injected `fetch` and timers (tests).
 */
export type ProofingDeps = {
  fetch: typeof fetch;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  /** The gallery's access ended (a new password) or proofing went away: the page shows what is true now. */
  reload: () => void;
};

export type { IdentifyInput, IdentifyResult } from '../visitor/identity';
export type NotesResult<T> = { ok: true; value: T } | { ok: false; message: string };

export type ProofingSnapshot = {
  me: VisitorState | null;
  /** What the visitor sees as hearted, or approved in approval mode (optimistic; the `favourites` list). */
  favourites: ReadonlySet<string>;
  /** Approval mode (D7.18): what the visitor sees as rejected (optimistic; the `rejected` list). */
  rejected: ReadonlySet<string>;
  /** Changes not yet confirmed by the server (queued or in flight). */
  pending: number;
  /** Three flushes failed: the changes are kept but not saved. */
  failed: boolean;
  message: string | null;
  /** The identify dialog: `first` (no visitor yet) or `more` (the gallery now asks for more, D7.23). */
  identify: 'first' | 'more' | null;
  busy: 'submit' | 'reopen' | null;
  /** The retouch chips the visitor sees as asked (optimistic), as `retouchKey(photo, kind)` (D7.15). */
  retouch: ReadonlySet<string>;
  /** Named lists (D7.17), oldest first, each with its photos as the visitor sees them (optimistic). */
  lists: readonly ListState[];
};

/** A named list in the snapshot. */
export type ListState = { id: string; name: string; photos: readonly string[] };

export type ListResult = { ok: true; id: string } | { ok: false; field: string | null; message: string };

const memberKey = (listId: string, photoId: string) => `${listId}|${photoId}`;

/** The photos with `photoId` in (appended) or out. */
const withMember = (photos: readonly string[], photoId: string, on: boolean): string[] => (on ? (photos.includes(photoId) ? [...photos] : [...photos, photoId]) : photos.filter((p) => p !== photoId));

function listStates(me: VisitorState | null): ListState[] {
  return (me?.lists ?? []).map((l) => ({ id: l.id, name: l.name, photos: [...l.photos] }));
}

function memberKeys(me: VisitorState | null): Set<string> {
  const keys = new Set<string>();
  for (const l of me?.lists ?? []) for (const photo of l.photos) keys.add(memberKey(l.id, photo));
  return keys;
}

/** One retouch request in `ProofingSnapshot.retouch`. */
export const retouchKey = (photoId: string, kind: string) => `${photoId}|${kind}`;

function retouchKeys(me: VisitorState | null): Set<string> {
  const keys = new Set<string>();
  for (const [photo, kinds] of Object.entries(me?.retouch ?? {})) for (const kind of kinds) keys.add(retouchKey(photo, kind));
  return keys;
}

export const REFUSAL_MESSAGES: Record<string, string> = {
  photo: 'Some photos are no longer in the gallery.',
  locked: 'Your selection is submitted. Choose Make a change to edit it.',
  cap: 'A list holds up to 2,000 photos.',
  off: 'That is not available in this gallery.',
};
export const NOT_SAVED = 'Your last changes were not saved. Try again.';
const FALLBACK = 'Something went wrong. Try again.';

type Envelope<T> = { data?: T; error?: string; errorCode?: string; details?: { message?: string; field?: string; retryAfterSeconds?: number } };
type ProofAnswer = { applied: number; refused: { i: number; reason: string }[]; counts: { favourites: number; rejected: number } };
type SelectionAnswer = { selection: VisitorState['selection']; count: number };

export class ProofingStore implements IdentityPort {
  private snapshot: ProofingSnapshot;
  private readonly listeners = new Set<() => void>();
  private queue: Queue = new Map();
  private confirmed: Set<string>;
  private inflight: ProofOp[] | null = null;
  private timer: unknown = null;
  private attempts = 0;
  private pendingHeart: string | null = null;
  /** A chip pressed before the visitor said who they are: applied once they answer (like a heart). */
  private pendingRetouch: { photo: string; kind: RetouchKind } | null = null;
  private confirmedRetouch: Set<string>;
  /** A verdict given before the visitor said who they are (approval mode, D7.18): applied once they answer. */
  private pendingVerdict: { photo: string; value: Verdict } | null = null;
  /** Approval mode (D7.18): what the server last confirmed as rejected. */
  private confirmedRejected: Set<string>;
  /** Named lists (D7.17): the memberships the server last confirmed, as `list|photo`. */
  private confirmedMembers: Set<string>;
  /** Other features waiting for the identify dialog's answer (`askIdentity`: a download, p09 D9.4). */
  private asked: ((ok: boolean) => void)[] = [];
  private settled: (() => void)[] = [];

  constructor(
    private readonly input: { slug: string; proofing: ViewProofing; me: VisitorState | null },
    private readonly deps: ProofingDeps,
  ) {
    this.confirmed = new Set(input.me?.favourites ?? []);
    this.confirmedRetouch = retouchKeys(input.me);
    this.confirmedRejected = new Set(input.me?.rejected ?? []);
    this.confirmedMembers = memberKeys(input.me);
    this.snapshot = {
      me: input.me,
      favourites: new Set(this.confirmed),
      rejected: new Set(this.confirmedRejected),
      pending: 0,
      failed: false,
      message: null,
      identify: null,
      busy: null,
      retouch: new Set(this.confirmedRetouch),
      lists: listStates(input.me),
    };
  }

  // ── the external store ────────────────────────────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ProofingSnapshot => this.snapshot;

  private set(patch: Partial<ProofingSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch, pending: this.queue.size + (this.inflight?.length ?? 0) };
    for (const listener of this.listeners) listener();
  }

  get proofing(): ViewProofing {
    return this.input.proofing;
  }

  get identifyMode(): ViewProofing['identify'] {
    return this.input.proofing.identify;
  }

  get turnstileSiteKey(): string {
    return this.input.proofing.turnstileSiteKey;
  }

  /** The identify dialog for another feature (a download, p09 D9.4): true once they answer, false on cancel. */
  askIdentity(kind: 'first' | 'more'): Promise<boolean> {
    return new Promise((resolve) => {
      this.asked.push(resolve);
      this.set({ identify: kind });
    });
  }

  private answerAsked(ok: boolean): void {
    const asked = this.asked;
    this.asked = [];
    for (const resolve of asked) resolve(ok);
  }

  /** Hearts show: favourites mode, a published gallery. */
  get heartsShown(): boolean {
    return this.input.proofing.mode === 'favourites' && !this.input.proofing.readOnly;
  }

  /** Notes on photos (D7.14) are open: the gallery's switch, a published gallery. */
  get notesShown(): boolean {
    return this.input.proofing.notes && !this.input.proofing.readOnly;
  }

  get locked(): boolean {
    return (this.snapshot.me?.selection.submittedAt ?? null) !== null;
  }

  /** Retouch chips (D7.15) are offered: the gallery's switch, a published gallery. */
  get retouchShown(): boolean {
    return this.input.proofing.retouch && !this.input.proofing.readOnly;
  }

  // ── retouch requests (plan p07 T7.10, D7.15) ──────────────────────────────

  /** Ask for (or take back) a retouch of this kind; through the proof queue, locked with the selection. */
  toggleRetouch(photoId: string, kind: RetouchKind): void {
    if (!this.retouchShown || this.locked) return;
    const me = this.snapshot.me;
    if (!me || !identityComplete(me, this.input.proofing.identify)) {
      this.pendingRetouch = { photo: photoId, kind };
      this.set({ identify: me ? 'more' : 'first' });
      return;
    }
    this.setRetouch(photoId, kind, !this.snapshot.retouch.has(retouchKey(photoId, kind)));
  }

  private setRetouch(photoId: string, kind: RetouchKind, on: boolean): void {
    const retouch = new Set(this.snapshot.retouch);
    const key = retouchKey(photoId, kind);
    if (on) retouch.add(key);
    else retouch.delete(key);
    this.queue = enqueue(this.queue, { op: 'retouch', photo: photoId, kind, on }, (op) => op.op === 'retouch' && op.on === this.confirmedRetouch.has(retouchKey(op.photo, op.kind)));
    this.attempts = 0;
    this.set({ retouch, failed: false });
    this.schedule();
  }

  // ── named lists (plan p07 T7.11, D7.17) ──────────────────────────────────

  /** Lists are offered: a published gallery (they never lock and are never submitted). */
  get listsShown(): boolean {
    return !this.input.proofing.readOnly;
  }

  /** Put the photo in (or take it out of) one of the visitor's lists: a proof op, batched with the hearts. */
  toggleInList(listId: string, photoId: string): void {
    const list = this.snapshot.lists.find((l) => l.id === listId);
    if (!this.listsShown || !list) return;
    this.setMember(listId, photoId, !list.photos.includes(photoId));
  }

  private setMember(listId: string, photoId: string, on: boolean): void {
    const lists = this.snapshot.lists.map((l) => (l.id === listId ? { ...l, photos: withMember(l.photos, photoId, on) } : l));
    this.queue = enqueue(this.queue, { op: 'list', list: listId, photo: photoId, on }, (op) => op.op === 'list' && op.on === this.confirmedMembers.has(memberKey(op.list, op.photo)));
    this.attempts = 0;
    this.set({ lists, failed: false });
    this.schedule();
  }

  /** A new list (≤ 10, 1–40 characters): asks who they are first when needed. */
  async createList(name: string): Promise<ListResult> {
    if (!this.canWriteNotes()) {
      this.askIdentify();
      return { ok: false, field: null, message: 'Tell us who you are first.' };
    }
    const { status, body } = await this.call<{ id: string; name: string }>(`/api/g/${this.input.slug}/lists`, 'POST', { name });
    if (status === 201 && body.data) {
      const created = body.data;
      this.set({ lists: [...this.snapshot.lists, { id: created.id, name: created.name, photos: [] }] });
      return { ok: true, id: created.id };
    }
    return this.listFailed(status, body);
  }

  async renameList(listId: string, name: string): Promise<ListResult> {
    const { status, body } = await this.call<{ id: string; name: string }>(`/api/g/${this.input.slug}/lists/${listId}`, 'PATCH', { name });
    if (status === 200 && body.data) {
      const renamed = body.data;
      this.set({ lists: this.snapshot.lists.map((l) => (l.id === listId ? { ...l, name: renamed.name } : l)) });
      return { ok: true, id: listId };
    }
    return this.listFailed(status, body);
  }

  /** Delete a list and its photos; queued changes to it are dropped (the server would refuse them). */
  async deleteList(listId: string): Promise<ListResult> {
    const { status, body } = await this.call<{ id: string }>(`/api/g/${this.input.slug}/lists/${listId}`, 'DELETE', {});
    if (status === 200 || status === 404) {
      this.queue = new Map([...this.queue].filter(([, op]) => !(op.op === 'list' && op.list === listId)));
      for (const key of [...this.confirmedMembers]) if (key.startsWith(`${listId}|`)) this.confirmedMembers.delete(key);
      this.set({ lists: this.snapshot.lists.filter((l) => l.id !== listId) });
      return { ok: true, id: listId };
    }
    return this.listFailed(status, body);
  }

  private listFailed(status: number, body: Envelope<unknown>): ListResult {
    if (status === 401 && body.errorCode === 'NOT_IDENTIFIED') this.set({ me: null, identify: 'first' });
    else if (status === 401 && body.errorCode === 'GALLERY_LOCKED') this.deps.reload();
    return { ok: false, field: body.details?.field ?? null, message: body.details?.message ?? (status === 429 ? 'Too many changes for now. Try again later.' : FALLBACK) };
  }

  /** Ops not saved: back to what the server holds, unless a newer op for the same target is queued (it decides). */
  private rollBack(ops: readonly ProofOp[], favourites: Set<string>, retouch: Set<string>, rejected: Set<string>): readonly ListState[] {
    let lists = this.snapshot.lists;
    for (const op of ops) {
      if (this.queue.has(opKey(op))) continue;
      if (op.op === 'verdict') {
        const confirmed = this.confirmedVerdict(op.photo);
        favourites.delete(op.photo);
        rejected.delete(op.photo);
        if (confirmed === 'approve') favourites.add(op.photo);
        if (confirmed === 'reject') rejected.add(op.photo);
      } else if (op.op === 'heart') {
        if (this.confirmed.has(op.photo)) favourites.add(op.photo);
        else favourites.delete(op.photo);
      } else if (op.op === 'retouch') {
        const key = retouchKey(op.photo, op.kind);
        if (this.confirmedRetouch.has(key)) retouch.add(key);
        else retouch.delete(key);
      } else if (op.op === 'list') {
        const on = this.confirmedMembers.has(memberKey(op.list, op.photo));
        lists = lists.map((l) => (l.id === op.list ? { ...l, photos: withMember(l.photos, op.photo, on) } : l));
      }
    }
    return lists;
  }

  // ── hearts ────────────────────────────────────────────────────────────────

  toggleHeart(photoId: string): void {
    if (!this.heartsShown || this.locked) return;
    const me = this.snapshot.me;
    if (!me || !identityComplete(me, this.input.proofing.identify)) {
      // Asked first (D7.3, D7.23); the heart is applied once they answer, dropped if they cancel.
      this.pendingHeart = photoId;
      this.set({ identify: me ? 'more' : 'first' });
      return;
    }
    this.setHeart(photoId, !this.snapshot.favourites.has(photoId));
  }

  // ── verdicts (approval mode, D7.18) ────────────────────────────────────────

  /** Approve and Reject show: approval mode, a published gallery. */
  get verdictsShown(): boolean {
    return this.input.proofing.mode === 'approval' && !this.input.proofing.readOnly;
  }

  /** A photo's verdict as the visitor sees it (approval mode). */
  verdictOf(photoId: string): Verdict {
    if (this.snapshot.favourites.has(photoId)) return 'approve';
    return this.snapshot.rejected.has(photoId) ? 'reject' : 'none';
  }

  /** Approve, reject or clear a photo (the buttons; `A`, `X`, `0` in the lightbox). */
  setVerdict(photoId: string, value: Verdict): void {
    if (!this.verdictsShown || this.locked) return;
    const me = this.snapshot.me;
    if (!me || !identityComplete(me, this.input.proofing.identify)) {
      this.pendingVerdict = { photo: photoId, value };
      this.set({ identify: me ? 'more' : 'first' });
      return;
    }
    this.applyVerdict(photoId, value);
  }

  private confirmedVerdict(photoId: string): Verdict {
    if (this.confirmed.has(photoId)) return 'approve';
    return this.confirmedRejected.has(photoId) ? 'reject' : 'none';
  }

  private applyVerdict(photoId: string, value: Verdict): void {
    const favourites = new Set(this.snapshot.favourites);
    const rejected = new Set(this.snapshot.rejected);
    favourites.delete(photoId);
    rejected.delete(photoId);
    if (value === 'approve') favourites.add(photoId);
    if (value === 'reject') rejected.add(photoId);
    this.queue = enqueue(this.queue, { op: 'verdict', photo: photoId, value }, (op) => op.op === 'verdict' && op.value === this.confirmedVerdict(op.photo));
    this.attempts = 0;
    this.set({ favourites, rejected, failed: false });
    this.schedule();
  }

  private setHeart(photoId: string, on: boolean): void {
    const favourites = new Set(this.snapshot.favourites);
    if (on) favourites.add(photoId);
    else favourites.delete(photoId);
    this.queue = enqueue(this.queue, { op: 'heart', photo: photoId, on }, (op) => op.op === 'heart' && op.on === this.confirmed.has(op.photo));
    this.attempts = 0;
    this.set({ favourites, failed: false });
    this.schedule();
  }

  private schedule(): void {
    if (this.timer !== null) this.deps.clearTimeout(this.timer);
    this.timer = null;
    if (this.inflight || this.queue.size === 0) return;
    if (this.queue.size >= FLUSH_MAX_OPS) {
      void this.flush();
      return;
    }
    this.timer = this.deps.setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, FLUSH_DELAY_MS);
  }

  private retryLater(ms: number): void {
    if (this.timer !== null) this.deps.clearTimeout(this.timer);
    this.timer = this.deps.setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, ms);
  }

  /** Send up to 50 queued ops. `keepalive` when the page is being hidden (the request outlives it). */
  async flush(opts: { keepalive?: boolean } = {}): Promise<void> {
    if (this.inflight || this.queue.size === 0) return this.idle();
    if (this.timer !== null) this.deps.clearTimeout(this.timer);
    this.timer = null;
    const { batch, rest } = takeBatch(this.queue);
    this.queue = rest;
    this.inflight = batch;
    this.set({});
    let res: Response | null = null;
    try {
      res = await this.deps.fetch(`/g/${this.input.slug}/proof`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ v: 1, ops: batch }),
        credentials: 'same-origin',
        keepalive: opts.keepalive === true,
      });
    } catch {
      res = null;
    }
    this.inflight = null;
    // Only an answered flush goes on with what is queued; a retry keeps its own timer.
    if ((await this.answer(batch, res)) === 'next') this.schedule();
    this.notifyIdle();
  }

  private async answer(batch: ProofOp[], res: Response | null): Promise<'next' | 'wait'> {
    const body = res ? ((await res.json().catch(() => ({}))) as Envelope<ProofAnswer>) : {};
    if (res?.ok && body.data) {
      this.attempts = 0;
      const refused = new Map(body.data.refused.map((r) => [r.i, r.reason]));
      const favourites = new Set(this.snapshot.favourites);
      const retouch = new Set(this.snapshot.retouch);
      const rejected = new Set(this.snapshot.rejected);
      const reasons = new Set<string>();
      const back: ProofOp[] = [];
      batch.forEach((op, i) => {
        const reason = refused.get(i);
        if (reason === undefined) {
          if (op.op === 'verdict') {
            this.confirmed.delete(op.photo);
            this.confirmedRejected.delete(op.photo);
            if (op.value === 'approve') this.confirmed.add(op.photo);
            if (op.value === 'reject') this.confirmedRejected.add(op.photo);
          } else {
            const [set, key] =
              op.op === 'heart' ? [this.confirmed, op.photo] : op.op === 'retouch' ? [this.confirmedRetouch, retouchKey(op.photo, op.kind)] : [this.confirmedMembers, memberKey(op.list, op.photo)];
            if (op.on) set.add(key);
            else set.delete(key);
          }
          return;
        }
        reasons.add(reason);
        back.push(op);
      });
      const lists = this.rollBack(back, favourites, retouch, rejected);
      const message = [...reasons].map((r) => REFUSAL_MESSAGES[r] ?? FALLBACK).join(' ') || null;
      this.set({ favourites, retouch, rejected, lists, failed: false, ...(message ? { message } : {}) });
      return 'next';
    }
    const code = body.errorCode;
    if ((res?.status === 401 && code === 'GALLERY_LOCKED') || res?.status === 404) {
      this.deps.reload();
      return 'wait';
    }
    if (res?.status === 401 && code === 'NOT_IDENTIFIED') {
      // The cookie is gone: ask again, keep the changes for the new visitor.
      this.queue = requeue(this.queue, batch);
      this.set({ me: null, identify: 'first', failed: true });
      return 'wait';
    }
    if (res?.status === 400) {
      // A request the server cannot read changes nothing: show what is saved.
      const favourites = new Set(this.snapshot.favourites);
      const retouch = new Set(this.snapshot.retouch);
      const rejected = new Set(this.snapshot.rejected);
      const lists = this.rollBack(batch, favourites, retouch, rejected);
      this.set({ favourites, retouch, rejected, lists, message: FALLBACK });
      return 'next';
    }
    this.queue = requeue(this.queue, batch);
    if (res?.status === 429) {
      this.set({});
      this.retryLater(Math.max(1, body.details?.retryAfterSeconds ?? 60) * 1000);
      return 'wait';
    }
    // A network error or a 5xx: retry after 1, 5 and 15 s, keeping the optimistic state.
    const delay = RETRY_DELAYS_MS[this.attempts];
    this.attempts += 1;
    if (delay === undefined) {
      this.set({ failed: true, message: NOT_SAVED });
      return 'wait';
    }
    this.set({});
    this.retryLater(delay);
    return 'wait';
  }

  /** Retry now (the "Try again" of `NOT_SAVED`). */
  retry(): void {
    this.attempts = 0;
    this.set({ failed: false, message: null });
    void this.flush();
  }

  private idle(): Promise<void> {
    if (!this.inflight) return Promise.resolve();
    return new Promise((resolve) => this.settled.push(resolve));
  }

  private notifyIdle(): void {
    for (const resolve of this.settled.splice(0)) resolve();
  }

  /** Everything queued saved (before a submit): true when nothing is left. */
  async flushAll(): Promise<boolean> {
    for (let rounds = 0; rounds < 10 && (this.queue.size > 0 || this.inflight); rounds += 1) {
      await this.idle();
      await this.flush();
      if (this.snapshot.failed || this.snapshot.identify) return false;
    }
    return this.queue.size === 0 && !this.inflight;
  }

  dismissMessage(): void {
    this.set({ message: null });
  }

  // ── who you are ───────────────────────────────────────────────────────────

  private async call<T>(url: string, method: 'POST' | 'PATCH' | 'DELETE', body: unknown): Promise<{ status: number; body: Envelope<T> }> {
    try {
      const res = await this.deps.fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
      return { status: res.status, body: (await res.json().catch(() => ({}))) as Envelope<T> };
    } catch {
      return { status: 0, body: {} };
    }
  }

  /** The dialog's answer: identify (Turnstile) the first time, PATCH what is missing after that. */
  async identify(input: IdentifyInput): Promise<IdentifyResult> {
    const more = this.snapshot.identify === 'more';
    const url = `/api/g/${this.input.slug}/visitor`;
    const { status, body } = more ? await this.call<{ name: string | null; email: string | null }>(url, 'PATCH', input) : await this.call<{ me: VisitorState }>(url, 'POST', input);
    if (status === 401 && body.errorCode === 'GALLERY_LOCKED') {
      this.deps.reload();
      return { ok: false, field: null, message: 'Enter the gallery password first.' };
    }
    if (status !== 200 || !body.data) {
      return { ok: false, field: body.details?.field ?? null, message: body.details?.message ?? (status === 429 ? 'Too many tries. Try again later.' : FALLBACK) };
    }
    let me: VisitorState;
    if (more) {
      const who = body.data as { name: string | null; email: string | null };
      me = { ...(this.snapshot.me as VisitorState), name: who.name, email: who.email };
    } else {
      // A new visitor: what the server holds is empty; the hearts already queued go to them.
      me = (body.data as { me: VisitorState }).me;
      this.confirmed = new Set(me.favourites);
      this.confirmedRetouch = retouchKeys(me);
      this.confirmedRejected = new Set(me.rejected);
      this.confirmedMembers = memberKeys(me);
    }
    this.set({ me, identify: null, failed: false, message: null, ...(more ? {} : { lists: listStates(me) }) });
    this.answerAsked(true);
    const heart = this.pendingHeart;
    const chip = this.pendingRetouch;
    const verdict = this.pendingVerdict;
    this.pendingHeart = null;
    this.pendingRetouch = null;
    this.pendingVerdict = null;
    if (verdict) this.applyVerdict(verdict.photo, verdict.value);
    else if (heart && !this.snapshot.favourites.has(heart)) this.setHeart(heart, true);
    else if (chip && !this.snapshot.retouch.has(retouchKey(chip.photo, chip.kind))) this.setRetouch(chip.photo, chip.kind, true);
    else this.schedule();
    return { ok: true };
  }

  cancelIdentify(): void {
    this.pendingHeart = null;
    this.pendingRetouch = null;
    this.pendingVerdict = null;
    this.set({ identify: null });
    this.answerAsked(false);
  }

  /** *Not you?* (D7.4): the cookie cleared; the next heart asks again. The selection stays for the studio. */
  async forget(): Promise<void> {
    await this.flushAll();
    await this.call(`/api/g/${this.input.slug}/visitor/forget`, 'POST', {});
    this.queue = new Map();
    this.confirmed = new Set();
    this.confirmedRetouch = new Set();
    this.confirmedRejected = new Set();
    this.confirmedMembers = new Set();
    this.set({ me: null, favourites: new Set(), retouch: new Set(), rejected: new Set(), lists: [], failed: false, message: null });
  }

  // ── notes on photos (plan p07 T7.9, D7.14) ────────────────────────────────

  /** The visitor may write: identified as the gallery asks (D7.23). Notes stay open after a submit. */
  canWriteNotes(): boolean {
    const me = this.snapshot.me;
    return me !== null && identityComplete(me, this.input.proofing.identify);
  }

  /** Ask who they are before a first note (the identify dialog, over the lightbox). */
  askIdentify(): void {
    this.set({ identify: this.snapshot.me ? 'more' : 'first' });
  }

  private notesFailed(status: number, body: Envelope<unknown>): { ok: false; message: string } {
    if (status === 401 && body.errorCode === 'NOT_IDENTIFIED') this.set({ me: null, identify: 'first' });
    else if ((status === 401 && body.errorCode === 'GALLERY_LOCKED') || (status === 404 && body.errorCode !== 'PHOTO_UNAVAILABLE')) this.deps.reload();
    return { ok: false, message: body.details?.message ?? (status === 429 ? 'Too many notes for now. Try again later.' : FALLBACK) };
  }

  /** This visitor's thread on a photo: their notes and the studio's replies, oldest first. */
  async loadThread(photoId: string): Promise<NotesResult<ThreadNote[]>> {
    let status = 0;
    let body: Envelope<ThreadNote[]> = {};
    try {
      const res = await this.deps.fetch(`/api/g/${this.input.slug}/notes?photo_id=${encodeURIComponent(photoId)}`, { credentials: 'same-origin' });
      status = res.status;
      body = (await res.json().catch(() => ({}))) as Envelope<ThreadNote[]>;
    } catch {
      // A network error: the message below.
    }
    return status === 200 && body.data ? { ok: true, value: body.data } : this.notesFailed(status, body);
  }

  /** Leave a note; the answer is the note as saved (its text cleaned). */
  async addNote(photoId: string, text: string): Promise<NotesResult<ThreadNote>> {
    const { status, body } = await this.call<ThreadNote>(`/api/g/${this.input.slug}/notes`, 'POST', { photoId, body: text });
    return status === 201 && body.data ? { ok: true, value: body.data } : this.notesFailed(status, body);
  }

  // ── submit and reopen (D7.9) ──────────────────────────────────────────────

  async submit(note: string): Promise<boolean> {
    this.set({ busy: 'submit', message: null });
    if (!(await this.flushAll())) {
      this.set({ busy: null, message: this.snapshot.message ?? NOT_SAVED });
      return false;
    }
    const { status, body } = await this.call<SelectionAnswer>(`/api/g/${this.input.slug}/selection/submit`, 'POST', { note });
    if (status === 200 && body.data && this.snapshot.me) {
      this.set({ busy: null, me: { ...this.snapshot.me, selection: body.data.selection } });
      return true;
    }
    if (status === 409 && body.errorCode === 'IDENTITY_REQUIRED') this.set({ busy: null, identify: 'more' });
    else if (status === 401 && body.errorCode === 'NOT_IDENTIFIED') this.set({ busy: null, me: null, identify: 'first' });
    else if (status === 401 && body.errorCode === 'GALLERY_LOCKED') this.deps.reload();
    else this.set({ busy: null, message: body.details?.message ?? FALLBACK });
    return false;
  }

  /** *Continue on another device* (D7.16): a 7-day link that sets this visitor on another browser. */
  async continueLink(): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
    const { status, body } = await this.call<{ url: string }>(`/api/g/${this.input.slug}/continue`, 'POST', {});
    if (status === 200 && body.data?.url) return { ok: true, url: body.data.url };
    if (status === 401 && body.errorCode === 'NOT_IDENTIFIED') this.set({ me: null, identify: 'first' });
    return { ok: false, message: body.details?.message ?? (status === 429 ? 'Too many links for now. Try again later.' : FALLBACK) };
  }

  async reopen(): Promise<boolean> {
    this.set({ busy: 'reopen', message: null });
    const { status, body } = await this.call<SelectionAnswer>(`/api/g/${this.input.slug}/selection/reopen`, 'POST', {});
    if (status === 200 && body.data && this.snapshot.me) {
      this.set({ busy: null, me: { ...this.snapshot.me, selection: body.data.selection } });
      return true;
    }
    if (status === 401 && body.errorCode === 'GALLERY_LOCKED') this.deps.reload();
    this.set({ busy: null, message: body.details?.message ?? FALLBACK });
    return false;
  }
}

export function browserDeps(): ProofingDeps {
  return {
    fetch: (...args) => fetch(...args),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (handle) => window.clearTimeout(handle as number),
    reload: () => window.location.reload(),
  };
}
