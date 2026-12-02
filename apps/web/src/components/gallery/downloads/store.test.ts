import { describe, expect, it, vi } from 'vitest';

import type { ViewDownloads } from '@/lib/edge/gallery/view';

import type { IdentityMe, IdentityPort } from '../visitor/identity';
import { DownloadStore, type DownloadStoreDeps, type ZipRunner, type ZipRunResult } from './store';

/**
 * The download store (plan p09 T9.3, D9.9): the dialogs first and once more after a refusal, saving and
 * the share sheet, and the ZIP runner contract with the ZIP panel (prepare in the click, one at a time).
 */
const DOWNLOADS: ViewDownloads = { sizes: ['web', 'full'], pin: false, identify: 'name', turnstileSiteKey: 'k' };
const PHOTO = '9d070500-0000-4000-8000-000000000001';
const FILE_URL = 'https://r2.example.test/originals/x?X-Amz-Signature=abc';

type Answer = Response | 'network';
const page = (name = 'IMG_0001.jpg') => Response.json({ data: { files: [{ photoId: PHOTO, setId: 's', name, bytes: 3, url: FILE_URL }], next: null } });
const refused = (status: number, errorCode: string) => Response.json({ errorCode, details: { message: errorCode } }, { status });

function identity(me: IdentityMe | null = { name: 'Maria', email: null }, answer = true, identifyMode: IdentityPort['identifyMode'] = 'name') {
  const askIdentity = vi.fn(async () => answer);
  const port: IdentityPort = {
    subscribe: () => () => {},
    getSnapshot: () => ({ identify: null, me }),
    identifyMode,
    turnstileSiteKey: 'k',
    identify: async () => ({ ok: true }),
    cancelIdentify: () => {},
    askIdentity,
  };
  return { port, askIdentity };
}

function harness(
  over: { downloads?: Partial<ViewDownloads>; me?: IdentityMe | null; identityAnswer?: boolean; identifyMode?: IdentityPort['identifyMode']; answers?: Answer[]; share?: boolean } = {},
) {
  const calls: { url: string; body: unknown }[] = [];
  const answers = [...(over.answers ?? [])];
  const saved: { blob: Blob; name: string }[] = [];
  const shared: File[] = [];
  const reload = vi.fn();
  let n = 0;
  const deps: DownloadStoreDeps = {
    fetch: (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : null });
      if (url === FILE_URL) return new Response(new Blob(['abc'], { type: 'image/jpeg' }));
      const next = answers.shift();
      if (next === 'network') throw new TypeError('network');
      return next ?? page();
    }) as typeof fetch,
    sleep: async () => {},
    reload,
    uuid: () => `0b9e6d3c-1f2a-4b5c-8d7e-${String(++n).padStart(12, '0')}`,
    save: (blob, name) => saved.push({ blob, name }),
    sharer: () => (over.share ? async (file) => void shared.push(file) : null),
  };
  const id = identity(over.me === undefined ? { name: 'Maria', email: null } : over.me, over.identityAnswer ?? true, over.identifyMode);
  const store = new DownloadStore(
    { slug: 's-1', galleryTitle: 'Maria & Jonas', sets: [{ id: 's', name: 'Ceremony' }], downloads: { ...DOWNLOADS, ...over.downloads }, identity: id.port },
    deps,
  );
  const pageCalls = () => calls.filter((c) => c.url === '/g/s-1/download');
  return { store, calls, pageCalls, saved, shared, reload, askIdentity: id.askIdentity };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('a single photo', () => {
  it('desktop: one URL request, the file fetched, saved with the server name', async () => {
    const h = harness();
    await h.store.downloadPhoto(PHOTO, 'full');
    expect(h.pageCalls()).toHaveLength(1);
    expect(h.pageCalls()[0]!.body).toMatchObject({ kind: 'single', size: 'full', photoIds: [PHOTO], action: expect.stringMatching(/^0b9e6d3c-/) });
    expect(h.saved).toHaveLength(1);
    expect(h.saved[0]!.name).toBe('IMG_0001.jpg');
    expect(h.store.getSnapshot()).toMatchObject({ single: null, message: null });
  });

  it('the original by default when allowed, else the web copy; a size not offered does nothing', async () => {
    expect(harness().store.defaultSize).toBe('full');
    const web = harness({ downloads: { sizes: ['web'] } });
    expect(web.store.defaultSize).toBe('web');
    await web.store.downloadPhoto(PHOTO, 'full');
    expect(web.pageCalls()).toEqual([]);
  });

  it('not identified yet: the dialog first; cancelled → nothing asked of the server', async () => {
    const h = harness({ me: null, identityAnswer: false });
    await h.store.downloadPhoto(PHOTO);
    expect(h.askIdentity).toHaveBeenCalledWith('first');
    expect(h.pageCalls()).toEqual([]);
    expect(h.store.getSnapshot().single).toBeNull();
  });

  it('the gallery asks for an email they did not give: the dialog in `more`', async () => {
    const h = harness({ me: { name: 'Maria', email: null }, identifyMode: 'email' });
    await h.store.downloadPhoto(PHOTO);
    expect(h.askIdentity).toHaveBeenCalledWith('more');
  });

  it('a PIN gallery: the PIN dialog first; a wrong PIN keeps it open with the message; the right one downloads', async () => {
    const h = harness({ downloads: { pin: true }, answers: [refused(400, 'PIN_WRONG'), Response.json({ data: { ok: true } })] });
    const done = h.store.downloadPhoto(PHOTO);
    await tick();
    expect(h.store.getSnapshot().pin).toEqual({ error: null, busy: false });
    await h.store.submitPin('1111');
    expect(h.store.getSnapshot().pin).toEqual({ error: 'PIN_WRONG', busy: false });
    await h.store.submitPin('4721');
    await done;
    expect(h.calls.filter((c) => c.url === '/api/g/s-1/downloads/pin').map((c) => c.body)).toEqual([{ pin: '1111' }, { pin: '4721' }]);
    expect(h.saved).toHaveLength(1);
    expect(h.store.getSnapshot().pin).toBeNull();
  });

  it('a refusal the visitor can answer (PIN_REQUIRED) → the dialog, then ONE retry', async () => {
    const h = harness({ answers: [refused(403, 'PIN_REQUIRED'), Response.json({ data: { ok: true } }), page()] });
    const done = h.store.downloadPhoto(PHOTO);
    await tick();
    await tick();
    expect(h.store.getSnapshot().pin).not.toBeNull();
    await h.store.submitPin('4721');
    await done;
    expect(h.pageCalls()).toHaveLength(2);
    expect(h.saved).toHaveLength(1);
  });

  it('NOT_IDENTIFIED (the cookie went away) → identify, then one retry', async () => {
    const h = harness({ answers: [refused(401, 'NOT_IDENTIFIED'), page()] });
    await h.store.downloadPhoto(PHOTO);
    expect(h.askIdentity).toHaveBeenCalledWith('first');
    expect(h.pageCalls()).toHaveLength(2);
    expect(h.saved).toHaveLength(1);
  });

  it('GALLERY_LOCKED reloads; DOWNLOAD_NOT_ALLOWED says so; a photo no longer there says so', async () => {
    const locked = harness({ answers: [refused(401, 'GALLERY_LOCKED')] });
    await locked.store.downloadPhoto(PHOTO);
    expect(locked.reload).toHaveBeenCalled();
    const refusedHere = harness({ answers: [refused(403, 'DOWNLOAD_NOT_ALLOWED')] });
    await refusedHere.store.downloadPhoto(PHOTO);
    expect(refusedHere.store.getSnapshot().message).toBe('Downloads are not available here.');
    const gone = harness({ answers: [Response.json({ data: { files: [], next: null } })] });
    await gone.store.downloadPhoto(PHOTO);
    expect(gone.store.getSnapshot().message).toBe('This photo is no longer in the gallery.');
  });

  it('a phone that can share: the first tap fetches, the second opens the share sheet with the file', async () => {
    const h = harness({ share: true });
    await h.store.downloadPhoto(PHOTO);
    expect(h.saved).toEqual([]);
    expect(h.store.getSnapshot().single).toEqual({ photoId: PHOTO, size: 'full', status: 'share' });
    await h.store.sharePhoto();
    expect(h.shared.map((f) => [f.name, f.type])).toEqual([['IMG_0001.jpg', 'image/jpeg']]);
    expect(h.store.getSnapshot().single).toBeNull();
  });
});

describe('ZIPs: the runner contract', () => {
  function runner(results: (ZipRunResult | 'abort')[] = []) {
    const order: string[] = [];
    const prepare = vi.fn((job: { resume: unknown }) => {
      order.push(`prepare:${String(job.resume)}`);
      return Promise.resolve('picker');
    });
    let release: (() => void) | null = null;
    const run = vi.fn(async (job: { prepared: unknown; resume: unknown; signal: AbortSignal; onProgress(p: unknown): void }) => {
      order.push(`run:${String(job.prepared)}:${String(job.resume)}`);
      job.onProgress({ files: 1 });
      const result = results.shift() ?? { ok: true };
      if (result === 'abort') {
        await new Promise<void>((resolve) => {
          release = resolve;
          job.signal.addEventListener('abort', () => resolve());
        });
        throw new DOMException('cancelled', 'AbortError');
      }
      return result;
    });
    return { runner: { prepare, run } as unknown as ZipRunner, prepare, run, order, release: () => release?.() };
  }

  it('no runner: no ZIP buttons (zipAvailable false) and startZip does nothing', () => {
    const h = harness();
    h.store.startZip({ scope: { kind: 'all' } });
    expect(h.store.getSnapshot()).toMatchObject({ zipAvailable: false, zip: null });
  });

  it('prepare is called synchronously in the click, then run with what it prepared; done', async () => {
    const h = harness();
    const r = runner();
    h.store.registerZipRunner(r.runner);
    expect(h.store.getSnapshot().zipAvailable).toBe(true);
    h.store.startZip({ scope: { kind: 'set', setId: 's' } });
    expect(r.prepare).toHaveBeenCalledTimes(1);
    expect(r.prepare.mock.calls[0]![0]).toMatchObject({ slug: 's-1', size: 'full', scope: { kind: 'set', setId: 's' }, galleryTitle: 'Maria & Jonas', sets: [{ id: 's', name: 'Ceremony' }], resume: null });
    await tick();
    await tick();
    expect(r.order).toEqual(['prepare:null', 'run:picker:null']);
    expect(h.store.getSnapshot().zip).toMatchObject({ status: 'done', progress: { files: 1 } });
  });

  it('one at a time: a second start is queued (its picker opens at its click) and runs after the first', async () => {
    const h = harness();
    const r = runner(['abort']);
    h.store.registerZipRunner(r.runner);
    h.store.startZip({ scope: { kind: 'all' } });
    await tick();
    h.store.startZip({ scope: { kind: 'set', setId: 's' } });
    expect(r.prepare).toHaveBeenCalledTimes(2);
    expect(h.store.getSnapshot().queued).toBe(1);
    expect(r.run).toHaveBeenCalledTimes(1);
    h.store.cancelZip();
    await tick();
    await tick();
    expect(r.run).toHaveBeenCalledTimes(2);
    expect(h.store.getSnapshot()).toMatchObject({ queued: 0, zip: { status: 'done', scope: { kind: 'set' } } });
  });

  it('a refusal mid-way (PIN_REQUIRED): paused with the PIN dialog; Continue (a click) prepares and runs from resume', async () => {
    const h = harness({ answers: [Response.json({ data: { ok: true } })] });
    const r = runner([{ ok: false, reason: 'pin', message: 'Enter the PIN', resume: 'R1' }]);
    h.store.registerZipRunner(r.runner);
    h.store.startZip({ scope: { kind: 'all' } });
    await tick();
    await tick();
    expect(h.store.getSnapshot().zip?.status).toBe('paused');
    expect(h.store.getSnapshot().pin).not.toBeNull();
    await h.store.submitPin('4721');
    expect(h.store.getSnapshot().zip?.status).toBe('paused');
    h.store.continueZip();
    await tick();
    await tick();
    expect(r.order).toEqual(['prepare:null', 'run:picker:null', 'prepare:R1', 'run:picker:R1']);
    expect(h.store.getSnapshot().zip?.status).toBe('done');
  });

  it('a failure: failed with the runner message; Retry (a click) continues from resume', async () => {
    const h = harness();
    const r = runner([{ ok: false, reason: 'file', message: '3 photos could not be downloaded.', resume: 'R7' }]);
    h.store.registerZipRunner(r.runner);
    h.store.startZip({ scope: { kind: 'all' } });
    await tick();
    await tick();
    expect(h.store.getSnapshot().zip).toMatchObject({ status: 'failed', message: '3 photos could not be downloaded.' });
    h.store.retryZip();
    await tick();
    await tick();
    expect(r.order.slice(-2)).toEqual(['prepare:R7', 'run:picker:R7']);
    expect(h.store.getSnapshot().zip?.status).toBe('done');
  });

  it('the dialogs before the first prepare when the view says so; after them, Continue', async () => {
    const h = harness({ me: null });
    const r = runner();
    h.store.registerZipRunner(r.runner);
    h.store.startZip({ scope: { kind: 'all' } });
    expect(r.prepare).not.toHaveBeenCalled();
    expect(h.store.getSnapshot().zip?.status).toBe('paused');
    await tick();
    expect(h.askIdentity).toHaveBeenCalledWith('first');
    h.store.continueZip();
    await tick();
    await tick();
    expect(r.order).toEqual(['prepare:null', 'run:picker:null']);
  });

  it('ready (T9.6: the hearts queued, for favourites): prepare at once in the click, the run only once ready resolves', async () => {
    const h = harness();
    const r = runner();
    h.store.registerZipRunner(r.runner);
    let saved!: () => void;
    const ready = new Promise<void>((resolve) => (saved = resolve));
    h.store.startZip({ scope: { kind: 'favourites' }, ready });
    expect(r.prepare).toHaveBeenCalledTimes(1);
    expect(r.prepare.mock.calls[0]![0]).toMatchObject({ scope: { kind: 'favourites' } });
    await tick();
    await tick();
    expect(r.run).not.toHaveBeenCalled();
    saved();
    await tick();
    await tick();
    expect(r.run).toHaveBeenCalledTimes(1);
    expect(h.store.getSnapshot().zip).toMatchObject({ status: 'done', scope: { kind: 'favourites' } });
  });

  it('a failed ready does not stop the ZIP (it holds what the server has)', async () => {
    const h = harness();
    const r = runner();
    h.store.registerZipRunner(r.runner);
    h.store.startZip({ scope: { kind: 'favourites' }, ready: Promise.reject(new Error('offline')) });
    await tick();
    await tick();
    expect(r.run).toHaveBeenCalledTimes(1);
  });

  it('a closed picker (prepare rejects) cancels silently', async () => {
    const h = harness();
    h.store.registerZipRunner({ prepare: () => Promise.reject(new DOMException('closed', 'AbortError')), run: vi.fn() } as unknown as ZipRunner);
    h.store.startZip({ scope: { kind: 'all' } });
    await tick();
    expect(h.store.getSnapshot().zip).toMatchObject({ status: 'cancelled', message: null });
  });
});
