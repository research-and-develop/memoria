import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { all, batch, first, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import type { Config, Db, Statement } from '@repo/platform/ports';

import { getGallery, setDownloadPinStatement } from '../../db/queries/galleries';
import { insertSetStatement } from '../../db/queries/photo_sets';
import { downloadVisitorRule } from '../../downloads/limits';
import { visitorWindowStart } from '../../proofing/limits';
import { makeGallery, makeReadyPhotos, makeVisitor } from '../../testing/galleryHarness';
import { downloadRoute } from '../routes';
import {
  accessCookieName,
  deriveGalleryKeys,
  downloadCookieName,
  proofCookieName,
  signAccessCookie,
  signDownloadCookie,
  signProofCookie,
  type GalleryKeys,
} from './access';
import { NO_CACHE, NO_MEDIA, type EdgeGalleryDeps } from './deps';
import { DOWNLOAD_URL_TTL_SECONDS, handleDownloadRequest, type DownloadAnswer } from './download';
import { decodeCursor } from './downloadRequest';

/**
 * `POST /g/<slug>/download` on a test D1 (plan p09 Tests → download.test.ts): the order (nothing written
 * before every check), the codes, ≤ 40 per answer, left-out photos, set and gallery paging with a cursor,
 * the URL's bucket, one event per action, the counter for singles only, the rate limits, and the two D1
 * calls (S9.1: one read batch, one write batch).
 */
const ORIGIN = 'https://gallery.example.test';
const NOW = new Date();
const S3 = {
  endpoint: 'https://account.r2.cloudflarestorage.com',
  bucket: 'memoria-media',
  originalsBucket: 'memoria-originals',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'secret-example',
};
const MEDIA: Config['media'] = { devSigningSecret: null, publicBaseUrl: null, s3: S3 };

let testDb: TestDb;
let keys: GalleryKeys;
beforeAll(async () => {
  testDb = await createTestDb();
  keys = await deriveGalleryKeys(new Uint8Array(32).fill(7));
});
afterEach(() => testDb.reset());
afterAll(() => testDb.dispose());

const opts = () => ({ db: testDb.db });

function recordingDb(db: Db) {
  const calls: Statement[][] = [];
  const wrapped: Db = {
    batch: (s) => (calls.push([...s]), db.batch(s)),
    all: (s) => (calls.push([s]), db.all(s)),
    first: (s) => (calls.push([s]), db.first(s)),
    run: (s) => (calls.push([s]), db.run(s)),
  };
  return { db: wrapped, calls };
}

function setup(over: { media?: Config['media'] | undefined; noMedia?: boolean } = {}) {
  const { db, calls } = recordingDb(testDb.db);
  const deps: EdgeGalleryDeps = {
    db,
    media: NO_MEDIA,
    assets: async () => new Response('unused', { status: 404 }),
    cache: NO_CACHE,
    config: {
      mediaBaseUrl: null,
      keys,
      turnstileSiteKey: '',
      appName: 'Memoria',
      isDevelopment: false,
      ...(over.noMedia ? {} : { media: over.media ?? MEDIA }),
      hashSalt: 'salt',
    },
    now: () => NOW,
    waitUntil: () => {},
  };
  return { deps, calls };
}

type World = { galleryId: string; slug: string; setId: string; photos: string[]; visitorId: string; cookie: string };

async function world(over: { photos?: number; purpose?: 'selection' | 'sharing'; settings?: Record<string, unknown>; email?: string | null } = {}): Promise<World> {
  const { id: galleryId, setId } = await makeGallery(testDb.db, 'Maria & Jonas');
  const photos = await makeReadyPhotos(testDb.db, galleryId, setId, over.photos ?? 3);
  await run(statement('UPDATE galleries SET purpose = ? WHERE id = ?', [over.purpose ?? 'sharing', galleryId]), opts());
  if (over.settings) await run(statement('UPDATE galleries SET settings = json_patch(settings, ?) WHERE id = ?', [JSON.stringify(over.settings), galleryId]), opts());
  const visitor = await makeVisitor(testDb.db, galleryId, { email: over.email ?? null });
  const slug = (await getGallery(galleryId, opts()))!.slug;
  const cookie = `${proofCookieName(galleryId)}=${await signProofCookie(keys.proof, { galleryId, visitorId: visitor.id })}`;
  return { galleryId, slug, setId, photos, visitorId: visitor.id, cookie };
}

const ACTION = '0b9e6d3c-1f2a-4b5c-8d7e-9f0a1b2c3d4e';
const ACTION_2 = '0b9e6d3c-1f2a-4b5c-8d7e-9f0a1b2c3d4f';

async function download(s: ReturnType<typeof setup>, w: Pick<World, 'slug' | 'cookie'>, body: unknown, init: { cookie?: string; headers?: Record<string, string> } = {}) {
  const req = new Request(`${ORIGIN}/g/${w.slug}/download`, {
    method: 'POST',
    headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7', cookie: init.cookie ?? w.cookie, ...init.headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const route = downloadRoute(new URL(req.url).pathname, req.method);
  if (!route) throw new Error('not the download route');
  return handleDownloadRequest(req, route, s.deps);
}

const single = (photo: string, size: 'web' | 'full' = 'full', action = ACTION) => ({ action, kind: 'single', size, photoIds: [photo] });
const dataOf = async (res: Response) => ((await res.json()) as { data: DownloadAnswer }).data;
const count = async (table: string) => (await first<{ n: number }>(statement(`SELECT count(*) AS n FROM ${table}`), opts()))!.n;
const events = () => all<{ id: string; kind: string; size: string; set_id: string | null; photo_count: number; bytes: number; visitor_id: string }>(statement('SELECT * FROM download_events ORDER BY id'), opts());
const nothingWritten = async () => {
  expect(await count('rate_limits')).toBe(0);
  expect(await count('download_events')).toBe(0);
  expect(await count('photo_downloads')).toBe(0);
};

describe('the order of the checks: nothing written until all pass', () => {
  it('cross-origin → 403, no mp_ → 401 NOT_IDENTIFIED, a bad body → 400: before any D1 call', async () => {
    const w = await world();
    for (const [init, body, status, code] of [
      [{ headers: { 'sec-fetch-site': 'cross-site' } }, single(w.photos[0]!), 403, 'FORBIDDEN'],
      [{ cookie: 'mv=x' }, single(w.photos[0]!), 401, 'NOT_IDENTIFIED'],
      [{}, { ...single(w.photos[0]!), kind: 'everything' }, 400, 'INVALID_PARAMS'],
      [{}, '{', 400, 'INVALID_PARAMS'],
    ] as const) {
      const s = setup();
      const res = await download(s, w, body, init);
      expect(res.status).toBe(status);
      expect(await res.json()).toMatchObject({ errorCode: code });
      expect(s.calls).toEqual([]);
    }
    await nothingWritten();
  });

  it("a tampered cookie, another gallery's, or a visitor row that is gone → 401 NOT_IDENTIFIED after one read", async () => {
    const w = await world();
    const other = await world();
    const at = w.cookie.length - 10;
    const tampered = `${w.cookie.slice(0, at)}${w.cookie[at] === 'A' ? 'B' : 'A'}${w.cookie.slice(at + 1)}`;
    const gone = `${proofCookieName(w.galleryId)}=${await signProofCookie(keys.proof, { galleryId: w.galleryId, visitorId: '0b5a29ce-2e47-4085-9e66-d2ec04debf13' })}`;
    for (const cookie of [tampered, `${proofCookieName(w.galleryId)}=${other.cookie.split('=')[1]}`, gone]) {
      const s = setup();
      const res = await download(s, w, single(w.photos[0]!), { cookie });
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ errorCode: 'NOT_IDENTIFIED' });
      expect(s.calls).toHaveLength(1);
    }
    await nothingWritten();
  });

  it('an unknown gallery → 404', async () => {
    const w = await world();
    const res = await download(setup(), { ...w, slug: 'no-such-gallery' }, single(w.photos[0]!));
    expect(res.status).toBe(404);
  });

  it('a password gallery without mg_ → 401 GALLERY_LOCKED; with it → 200', async () => {
    const w = await world();
    await run(statement(`UPDATE galleries SET access = 'password', password_sealed = 'x' WHERE id = ?`, [w.galleryId]), opts());
    const locked = await download(setup(), w, single(w.photos[0]!));
    expect(locked.status).toBe(401);
    expect(await locked.json()).toMatchObject({ errorCode: 'GALLERY_LOCKED' });
    await nothingWritten();
    const mg = `${accessCookieName(w.galleryId)}=${await signAccessCookie(keys.access, { galleryId: w.galleryId, passwordVersion: 1, now: NOW })}`;
    expect((await download(setup(), w, single(w.photos[0]!), { cookie: `${w.cookie}; ${mg}` })).status).toBe(200);
  });

  it.each([
    ['downloads off (a selection gallery by default)', { purpose: 'selection' as const }, 'web', 'DOWNLOAD_NOT_ALLOWED'],
    ['a forged full on a web-only gallery', { settings: { downloads: { mode: 'web' } } }, 'full', 'DOWNLOAD_NOT_ALLOWED'],
    ['an original from a selection gallery in Full resolution (never)', { purpose: 'selection' as const, settings: { downloads: { mode: 'full' } } }, 'full', 'DOWNLOAD_NOT_ALLOWED'],
    ['After delivery, still a selection gallery', { purpose: 'selection' as const, settings: { downloads: { mode: 'after' } } }, 'web', 'DOWNLOAD_NOT_ALLOWED'],
    ['the gallery asks for an email the visitor did not give (D7.23)', { settings: { identify: 'email' } }, 'full', 'IDENTITY_REQUIRED'],
  ] as const)('%s → 403 %s, nothing written', async (_label, over, size, code) => {
    const w = await world(over);
    const res = await download(setup(), w, single(w.photos[0]!, size));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ errorCode: code });
    await nothingWritten();
  });

  it('a selection gallery in Web size serves the web copy', async () => {
    const w = await world({ purpose: 'selection', settings: { downloads: { mode: 'web' } } });
    expect((await download(setup(), w, single(w.photos[0]!, 'web'))).status).toBe(200);
  });

  it('a PIN: no mk_ → 403 PIN_REQUIRED; a valid mk_ → 200; after a PIN change → 403 again', async () => {
    const w = await world();
    await run(setDownloadPinStatement({ id: w.galleryId, sealed: 'sealed', now: NOW.toISOString() }), opts());
    const res = await download(setup(), w, single(w.photos[0]!));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ errorCode: 'PIN_REQUIRED' });
    await nothingWritten();

    const mk = `${downloadCookieName(w.galleryId)}=${await signDownloadCookie(keys.download, { galleryId: w.galleryId, visitorId: w.visitorId, pinVersion: 1, now: NOW })}`;
    expect((await download(setup(), w, single(w.photos[0]!), { cookie: `${w.cookie}; ${mk}` })).status).toBe(200);
    await run(setDownloadPinStatement({ id: w.galleryId, sealed: 'sealed-2', now: NOW.toISOString() }), opts());
    expect((await download(setup(), w, single(w.photos[0]!), { cookie: `${w.cookie}; ${mk}` })).status).toBe(403);
  });

  it('no media config → 503 MEDIA_NOT_CONFIGURED, nothing written', async () => {
    const w = await world();
    for (const s of [setup({ noMedia: true }), setup({ media: { devSigningSecret: null, publicBaseUrl: null, s3: null } })]) {
      const res = await download(s, w, single(w.photos[0]!));
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ errorCode: 'MEDIA_NOT_CONFIGURED' });
    }
    await nothingWritten();
  });
});

describe('the answer', () => {
  it('a single original: presigned from originals for 15 min, named by its filename; one event and one counter; TWO D1 calls (S9.1)', async () => {
    const w = await world();
    const s = setup();
    const res = await download(s, w, single(w.photos[0]!));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const { files, next } = await dataOf(res);
    expect(next).toBeNull();
    expect(files).toHaveLength(1);
    const file = files[0]!;
    expect(file).toMatchObject({ photoId: w.photos[0], setId: w.setId, bytes: 5_000_000 });
    expect(file.name).toMatch(/^IMG_\d{4}\.jpg$/);
    const url = new URL(file.url);
    expect(`${url.origin}${url.pathname}`).toBe(`${S3.endpoint}/memoria-originals/galleries/${w.galleryId}/${w.photos[0]}/original.jpg`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe(String(DOWNLOAD_URL_TTL_SECONDS));
    expect(url.searchParams.get('response-content-disposition')).toContain(file.name);
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(s.calls).toHaveLength(2);

    expect(await events()).toEqual([expect.objectContaining({ id: ACTION, kind: 'single', size: 'full', set_id: null, photo_count: 1, bytes: 5_000_000, visitor_id: w.visitorId })]);
    const counter = await first<{ count: number; gallery_id: string }>(statement('SELECT count, gallery_id FROM photo_downloads WHERE photo_id = ?', [w.photos[0]!]), opts());
    expect(counter).toEqual({ count: 1, gallery_id: w.galleryId });
    await download(setup(), w, single(w.photos[0]!, 'full', ACTION_2));
    expect((await first<{ count: number }>(statement('SELECT count FROM photo_downloads WHERE photo_id = ?', [w.photos[0]!]), opts()))!.count).toBe(2);
    expect(await count('download_events')).toBe(2);
  });

  it.each([
    ['a public gallery with a media domain: its public URL', 'public', 'https://media.example.test', (w: World, url: string) => url.startsWith(`https://media.example.test/galleries/${w.galleryId}/`)],
    ['a public gallery without one: a presigned GET of media', 'public', null, (w: World, url: string) => url.startsWith(`${S3.endpoint}/memoria-media/galleries/${w.galleryId}/`) && url.includes('X-Amz-Signature')],
    ['a protected gallery: a presigned GET of originals (D6.21)', 'protected', 'https://media.example.test', (w: World, url: string) => url.startsWith(`${S3.endpoint}/memoria-originals/galleries/${w.galleryId}/`)],
  ] as const)('web size, %s; named <stem>-web.<ext>, no bytes', async (_label, delivery, publicBaseUrl, check) => {
    const w = await world();
    await run(statement('UPDATE galleries SET delivery = ? WHERE id = ?', [delivery, w.galleryId]), opts());
    const { files } = await dataOf(await download(setup({ media: { ...MEDIA, publicBaseUrl } }), w, single(w.photos[0]!, 'web')));
    expect(files[0]!.url).toMatch(/\/abcd2345\/display\.webp/);
    expect(check(w, files[0]!.url)).toBe(true);
    expect(files[0]).toMatchObject({ bytes: null, name: expect.stringMatching(/^IMG_\d{4}-web\.webp$/) });
    expect(await events()).toEqual([expect.objectContaining({ size: 'web', bytes: 0, photo_count: 1 })]);
  });

  it('hidden, deleted and foreign photos are left out (200, no event)', async () => {
    const w = await world();
    const other = await world();
    await run(statement('UPDATE photos SET hidden = 1 WHERE id = ?', [w.photos[0]!]), opts());
    for (const photo of [w.photos[0]!, other.photos[0]!]) {
      const res = await download(setup(), w, single(photo));
      expect(res.status).toBe(200);
      expect(await dataOf(res)).toEqual({ files: [], next: null });
    }
    expect(await count('download_events')).toBe(0);
    expect(await count('photo_downloads')).toBe(0);
  });

  it('a set: ≤ 40 per answer in its order, a cursor, ONE event across the requests, no counters', async () => {
    const w = await world({ photos: 45 });
    const first1 = await dataOf(await download(setup(), w, { action: ACTION, kind: 'set', size: 'full', setId: w.setId }));
    expect(first1.files).toHaveLength(40);
    expect(first1.files.map((f) => f.photoId)).toEqual(w.photos.slice(0, 40));
    expect(decodeCursor(first1.next)?.setId).toBe(w.setId);
    const second = await dataOf(await download(setup(), w, { action: ACTION, kind: 'set', size: 'full', setId: w.setId, cursor: first1.next }));
    expect(second.files.map((f) => f.photoId)).toEqual(w.photos.slice(40));
    expect(second.next).toBeNull();
    expect(await events()).toEqual([expect.objectContaining({ id: ACTION, kind: 'set', set_id: w.setId, photo_count: 45, bytes: 45 * 5_000_000 })]);
    expect(await count('photo_downloads')).toBe(0);
  });

  it('the whole gallery: set by set in position order, each file with its set; a page never spans two sets', async () => {
    const w = await world({ photos: 2 });
    const second = '5e700000-0000-4000-8000-0000000000b2';
    await batch([insertSetStatement({ id: second, galleryId: w.galleryId, name: 'Party', now: NOW.toISOString() })], opts());
    const more = await makeReadyPhotos(testDb.db, w.galleryId, second, 3);
    await run(statement('UPDATE photos SET hidden = 1 WHERE id = ?', [more[1]!]), opts());

    const a = await dataOf(await download(setup(), w, { action: ACTION, kind: 'all', size: 'full' }));
    expect(a.files.map((f) => [f.photoId, f.setId])).toEqual(w.photos.map((p) => [p, w.setId]));
    expect(decodeCursor(a.next)).toEqual({ setId: second, afterSortKey: '' });
    const b = await dataOf(await download(setup(), w, { action: ACTION, kind: 'all', size: 'full', cursor: a.next }));
    expect(b.files.map((f) => [f.photoId, f.setId])).toEqual([more[0], more[2]].map((p) => [p, second]));
    expect(b.next).toBeNull();
    expect(await events()).toEqual([expect.objectContaining({ kind: 'all', set_id: null, photo_count: 4 })]);
  });

  it('my favourites (T9.6): only MY hearted, visible photos, set by set in the gallery order; one event of kind favourites', async () => {
    const w = await world({ photos: 4 });
    const second = '5e700000-0000-4000-8000-0000000000c2';
    await batch([insertSetStatement({ id: second, galleryId: w.galleryId, name: 'Party', now: NOW.toISOString() })], opts());
    const more = await makeReadyPhotos(testDb.db, w.galleryId, second, 3);
    const listOf = async (visitorId: string) =>
      (await first<{ id: string }>(statement("SELECT id FROM favorite_lists WHERE visitor_id = ? AND kind = 'favourites'", [visitorId]), opts()))!.id;
    const heart = async (visitorId: string, photos: string[]) => {
      const list = await listOf(visitorId);
      for (const p of photos) await run(statement('INSERT INTO favorites (list_id, photo_id, gallery_id, created_at) VALUES (?, ?, ?, ?)', [list, p, w.galleryId, NOW.toISOString()]), opts());
    };
    // Mine: two in the first set (one hidden), two in the second, hearted out of order.
    await heart(w.visitorId, [more[2]!, w.photos[3]!, w.photos[1]!, more[0]!]);
    await run(statement('UPDATE photos SET hidden = 1 WHERE id = ?', [w.photos[3]!]), opts());
    // Another visitor's hearts never come with mine.
    await makeVisitor(testDb.db, w.galleryId, { name: 'Eve', hearts: [w.photos[0]!, more[1]!] });

    const a = await dataOf(await download(setup(), w, { action: ACTION, kind: 'favourites', size: 'full' }));
    expect(a.files.map((f) => [f.photoId, f.setId])).toEqual([[w.photos[1], w.setId]]);
    expect(decodeCursor(a.next)).toEqual({ setId: second, afterSortKey: '' });
    const b = await dataOf(await download(setup(), w, { action: ACTION, kind: 'favourites', size: 'full', cursor: a.next }));
    expect(b.files.map((f) => f.photoId)).toEqual([more[0], more[2]]);
    expect(b.next).toBeNull();
    expect(await events()).toEqual([expect.objectContaining({ id: ACTION, kind: 'favourites', set_id: null, photo_count: 3 })]);
    expect(await count('photo_downloads')).toBe(0);
  });

  it('my favourites with none hearted: empty pages to the end, no event', async () => {
    const w = await world({ photos: 2 });
    const page = await dataOf(await download(setup(), w, { action: ACTION, kind: 'favourites', size: 'web' }));
    expect(page).toEqual({ files: [], next: null });
    expect(await count('download_events')).toBe(0);
  });

  it("a cursor naming a set that is gone → 400 (start again); another gallery's set → nothing", async () => {
    const w = await world();
    const other = await world();
    const gone = await download(setup(), w, { action: ACTION, kind: 'all', size: 'full', cursor: btoa(`${other.setId}|`) });
    expect(gone.status).toBe(400);
    expect(await dataOf(await download(setup(), w, { action: ACTION, kind: 'set', size: 'full', setId: other.setId }))).toEqual({ files: [], next: null });
    // The request was counted (its rate-limit hits); no event for an empty page.
    expect(await count('download_events')).toBe(0);
  });

  it("an action id reused by another visitor changes nothing of the first visitor's event", async () => {
    const w = await world();
    await download(setup(), w, single(w.photos[0]!));
    const intruder = await makeVisitor(testDb.db, w.galleryId, { name: 'Eve' });
    const cookie = `${proofCookieName(w.galleryId)}=${await signProofCookie(keys.proof, { galleryId: w.galleryId, visitorId: intruder.id })}`;
    expect((await download(setup(), w, single(w.photos[1]!), { cookie })).status).toBe(200);
    expect(await events()).toEqual([expect.objectContaining({ id: ACTION, visitor_id: w.visitorId, photo_count: 1 })]);
  });
});

describe('the rate limits', () => {
  it('past 120 an hour per visitor → 429 with Retry-After; the hit is counted, nothing else written', async () => {
    const w = await world();
    const rule = downloadVisitorRule(w.visitorId);
    const windowStart = visitorWindowStart(NOW, rule.windowSeconds);
    await run(statement('INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, ?)', [rule.bucket, windowStart, rule.limit]), opts());
    const res = await download(setup(), w, single(w.photos[0]!));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ errorCode: 'RATE_LIMITED', details: { retryAfterSeconds: expect.any(Number) } });
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await count('download_events')).toBe(0);
    expect(await count('photo_downloads')).toBe(0);
  });

  it('past 600 an hour per IP → 429, whoever the visitor', async () => {
    const w = await world();
    await download(setup(), w, single(w.photos[0]!));
    const ipBucket = (await all<{ bucket: string }>(statement(`SELECT bucket FROM rate_limits WHERE bucket LIKE 'downloads:ip:%'`), opts()))[0]!.bucket;
    expect(ipBucket).toMatch(/^downloads:ip:[0-9a-f]{32}$/);
    expect(ipBucket).not.toContain('203.0.113.7');
    await run(statement('UPDATE rate_limits SET count = 600 WHERE bucket = ?', [ipBucket]), opts());
    expect((await download(setup(), w, single(w.photos[1]!, 'full', ACTION_2))).status).toBe(429);
    expect(await count('download_events')).toBe(1);
  });
});

describe('a replaced original (plan p05 M5, D5.28)', () => {
  it('the full-size URL follows original_rev to the edit, never the proof it replaced', async () => {
    const w = await world();
    await run(statement(`UPDATE photos SET original_rev = 'edit2345', content_type = 'image/png' WHERE id = ?`, [w.photos[0]!]), opts());
    const res = await download(setup(), w, single(w.photos[0]!));
    const url = new URL((await dataOf(res)).files[0]!.url);
    expect(url.pathname).toBe(`/memoria-originals/galleries/${w.galleryId}/${w.photos[0]}/edit2345/original.png`);
  });
});
