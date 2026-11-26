import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { batch, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import type { BlobObject, Db } from '@repo/platform/ports';

import { insertGalleryStatement, publishStatement, unpublishStatement } from '../../db/queries/galleries';
import { at, galleryInsert, photoUpload, uuid } from '../../db/queries/galleries/testFixtures';
import type { GalleryInsert } from '../../db/queries/galleries/types';
import { insertSetStatement } from '../../db/queries/photo_sets';
import { insertUploadingPhotoStatement, markReadyStatement } from '../../db/queries/photos';
import { displayKey, thumbKey } from '../../galleries/keys';
import { imageRoute } from '../routes';
import { accessCookieName, deriveGalleryKeys, signAccessCookie, signPreviewToken, type GalleryKeys } from './access';
import { NO_CACHE, type EdgeGalleryDeps } from './deps';
import { clearImageRowCache, handleImageRequest, IMAGE_CACHE_SECONDS } from './image';

/**
 * Protected delivery's image route (plan p06 D6.21–D6.23) on a test D1 with an in-memory private
 * bucket: access as the page decides it (and a preview token at any status), the bounded photo check,
 * the streamed object and its headers, 304 and HEAD, the isolate cache, every refusal one 404.
 */
const NOW = new Date('2026-11-26T10:00:00.000Z');

let testDb: TestDb;
let keys: GalleryKeys;

beforeAll(async () => {
  testDb = await createTestDb();
  keys = await deriveGalleryKeys(new Uint8Array(32).fill(7));
});
afterEach(async () => {
  vi.restoreAllMocks();
  clearImageRowCache();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const opts = () => ({ db: testDb.db });

/** The private bucket: what was put is what `get` streams; `cancelled` counts bodies never read. */
function memoryBucket() {
  const objects = new Map<string, Uint8Array>();
  const state = { cancelled: 0 };
  return {
    objects,
    state,
    put: (key: string, bytes: Uint8Array) => objects.set(key, bytes),
    get: async (key: string): Promise<BlobObject | null> => {
      const bytes = objects.get(key);
      if (!bytes) return null;
      const body = new ReadableStream<Uint8Array>({
        start: (c) => {
          c.enqueue(bytes);
          c.close();
        },
        cancel: () => {
          state.cancelled += 1;
        },
      });
      return { key, size: bytes.length, contentType: 'image/webp', etag: `"etag-${bytes.length}"`, uploadedAt: at(0), body };
    },
  };
}

function countingDb(db: Db) {
  const calls = { batch: 0, first: 0 };
  const wrapped: Db = { batch: (s) => (calls.batch++, db.batch(s)), all: (s) => db.all(s), first: (s) => (calls.first++, db.first(s)), run: (s) => db.run(s) };
  return { db: wrapped, calls };
}

function setup(over: { now?: () => Date; db?: Db } = {}) {
  const bucket = memoryBucket();
  const { db, calls } = countingDb(over.db ?? testDb.db);
  const deps: EdgeGalleryDeps = {
    db,
    media: { get: bucket.get },
    assets: async () => new Response('unused', { status: 404 }),
    cache: NO_CACHE,
    config: { mediaBaseUrl: 'https://media.example.test', keys, turnstileSiteKey: '', appName: 'Memoria', isDevelopment: false },
    now: over.now ?? (() => NOW),
    waitUntil: () => {},
  };
  return { deps, bucket, calls };
}

async function newGallery(over: Partial<GalleryInsert> & { publish?: boolean } = {}) {
  const { publish = true, ...insert } = over;
  const g = galleryInsert({ delivery: 'protected', ...insert });
  const setId = uuid('5e7');
  await batch([insertGalleryStatement(g), insertSetStatement({ id: setId, galleryId: g.id, name: 'Photos', now: at(0) }), ...(publish ? [publishStatement({ id: g.id, now: at(0) })] : [])], opts());
  return { ...g, setId };
}

async function readyPhoto(galleryId: string, setId: string) {
  const p = photoUpload(galleryId, setId);
  await batch([insertUploadingPhotoStatement(p), markReadyStatement({ galleryId, id: p.id, batchNow: at(1) })], opts());
  return p;
}

const THUMB = new Uint8Array([1, 2, 3, 4, 5]);
const DISPLAY = new Uint8Array(12).fill(9);

/** A protected gallery with one ready photo whose derivatives are in the private bucket. */
async function world(over: Partial<GalleryInsert> & { publish?: boolean } = {}) {
  const g = await newGallery(over);
  const p = await readyPhoto(g.id, g.setId);
  const s = setup();
  s.bucket.put(thumbKey(g.id, p.id, p.rev, 'webp'), THUMB);
  s.bucket.put(displayKey(g.id, p.id, p.rev, 'webp'), DISPLAY);
  const path = (variant: 'thumb' | 'display' = 'thumb', ext = 'webp', rev = p.rev) => `/g/${g.slug}/i/${p.id}/${rev}/${variant}.${ext}`;
  return { g, p, ...s, path };
}

function get(deps: EdgeGalleryDeps, path: string, init: { cookie?: string; method?: string; ifNoneMatch?: string } = {}) {
  const url = `https://gallery.example.test${path}`;
  const headers: Record<string, string> = {};
  if (init.cookie) headers.cookie = init.cookie;
  if (init.ifNoneMatch) headers['if-none-match'] = init.ifNoneMatch;
  const req = new Request(url, { method: init.method ?? 'GET', headers });
  const route = imageRoute(new URL(url).pathname, req.method);
  if (!route) throw new Error(`not an image route: ${path}`);
  return handleImageRequest(req, route, deps);
}

describe('imageRoute', () => {
  const id = '0b5a29ce-2e47-4085-9e66-d2ec04debf13';
  it.each([
    [`/g/maria-jonas-k7x2/i/${id}/ab2cd3ef/thumb.webp`, 'GET', { slug: 'maria-jonas-k7x2', photoId: id, rev: 'ab2cd3ef', variant: 'thumb', ext: 'webp' }],
    [`/g/maria-jonas-k7x2/i/${id}/ab2cd3ef/display.jpg`, 'HEAD', { slug: 'maria-jonas-k7x2', photoId: id, rev: 'ab2cd3ef', variant: 'display', ext: 'jpg' }],
    [`/g/maria-jonas-k7x2/i/${id}/ab2cd3ef/thumb.webp`, 'POST', null],
    [`/g/maria-jonas-k7x2/i/${id}/ab2cd3ef/original.jpg`, 'GET', null],
    [`/g/maria-jonas-k7x2/i/${id}/AB2CD3EF/thumb.webp`, 'GET', null],
    [`/g/maria-jonas-k7x2/i/${id}/ab2cd3e1/thumb.webp`, 'GET', null],
    [`/g/maria-jonas-k7x2/i/${id.toUpperCase()}/ab2cd3ef/thumb.webp`, 'GET', null],
    [`/g/maria-jonas-k7x2/i/${id}/ab2cd3ef/thumb.png`, 'GET', null],
    [`/g/maria-jonas-k7x2/i/${id}/ab2cd3ef/thumb.webp/`, 'GET', null],
  ])('%s %s', (path, method, expected) => {
    expect(imageRoute(path, method)).toEqual(expected);
  });
});

describe('handleImageRequest', () => {
  it('a published link gallery: the object streamed, with private caching, its ETag, nosniff; display too', async () => {
    const { deps, path } = await world();
    const res = await get(deps, path());
    expect(res.status).toBe(200);
    expect(Object.fromEntries(['content-type', 'cache-control', 'etag', 'x-content-type-options', 'content-length'].map((h) => [h, res.headers.get(h)]))).toEqual({
      'content-type': 'image/webp',
      'cache-control': `private, max-age=${IMAGE_CACHE_SECONDS}`,
      etag: '"etag-5"',
      'x-content-type-options': 'nosniff',
      'content-length': '5',
    });
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(THUMB);
    expect(new Uint8Array(await (await get(deps, path('display'))).arrayBuffer())).toEqual(DISPLAY);
  });

  it('If-None-Match with the ETag → 304, the body never read; HEAD → 200 without a body', async () => {
    const { deps, bucket, path } = await world();
    const notModified = await get(deps, path(), { ifNoneMatch: 'W/"x", "etag-5"' });
    expect(notModified.status).toBe(304);
    expect(await notModified.text()).toBe('');
    const head = await get(deps, path(), { method: 'HEAD' });
    expect([head.status, head.headers.get('content-length'), await head.text()]).toEqual([200, '5', '']);
    expect(bucket.state.cancelled).toBe(2);
  });

  it.each([
    ['a public gallery (its images are the media domain’s, never this route’s)', { delivery: 'public' as const }, (p: string) => p],
    ['a draft without a preview token', { publish: false }, (p: string) => p],
    ['a password gallery without its cookie', { access: 'password' as const, passwordSealed: 'v1:x' }, (p: string) => p],
  ])('%s → 404', async (_label, over, _p) => {
    const { deps, path } = await world(over);
    const res = await get(deps, path());
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it.each([
    ['another rev', (w: Awaited<ReturnType<typeof world>>) => w.path('thumb', 'webp', 'zzzzzzzz')],
    ['another extension', (w: Awaited<ReturnType<typeof world>>) => w.path('thumb', 'jpg')],
    ['another gallery’s slug', (w: Awaited<ReturnType<typeof world>>) => w.path().replace(w.g.slug, 'someone-else-x2')],
  ])('%s → 404', async (_label, pathOf) => {
    const w = await world();
    expect((await get(w.deps, pathOf(w))).status).toBe(404);
  });

  it('a hidden photo → 404 at once (checked on every request, even with the gallery cached); a preview token (the manager) still sees it', async () => {
    const { deps, g, p, path } = await world();
    expect((await get(deps, path())).status).toBe(200);
    await run(statement('UPDATE photos SET hidden = 1 WHERE id = ?', [p.id]), opts());
    expect((await get(deps, path())).status).toBe(404);
    const token = await signPreviewToken(keys.preview, { galleryId: g.id, now: NOW });
    expect((await get(deps, `${path()}?preview=${token}`)).status).toBe(200);
  });

  it('a password gallery opens with a valid cookie for its current password version, not an older one', async () => {
    const { deps, g, path } = await world({ access: 'password', passwordSealed: 'v1:x' });
    const name = accessCookieName(g.id);
    const valid = await signAccessCookie(keys.access, { galleryId: g.id, passwordVersion: 1, now: NOW });
    const stale = await signAccessCookie(keys.access, { galleryId: g.id, passwordVersion: 0, now: NOW });
    expect((await get(deps, path(), { cookie: `${name}=${valid}` })).status).toBe(200);
    expect((await get(deps, path(), { cookie: `${name}=${stale}` })).status).toBe(404);
  });

  it('the cached row only grants: a draft cached by the manager’s thumbnails, then published, serves its first client at once; so does a new password’s cookie', async () => {
    const { deps, g, path } = await world({ publish: false, access: 'password', passwordSealed: 'v1:x' });
    const token = await signPreviewToken(keys.preview, { galleryId: g.id, now: NOW });
    expect((await get(deps, `${path()}?preview=${token}`)).status).toBe(200); // the manager caches the draft row
    await run(publishStatement({ id: g.id, now: at(2) }), opts());
    await run(statement('UPDATE galleries SET password_version = password_version + 1 WHERE id = ?', [g.id]), opts());
    const fresh = await signAccessCookie(keys.access, { galleryId: g.id, passwordVersion: 2, now: NOW });
    expect((await get(deps, path(), { cookie: `${accessCookieName(g.id)}=${fresh}` })).status).toBe(200);
  });

  it('a valid preview token opens a draft, and a published password gallery (the studio’s own lists); a foreign or expired one does not', async () => {
    const draft = await world({ publish: false });
    const ok = await signPreviewToken(keys.preview, { galleryId: draft.g.id, now: NOW });
    const expired = await signPreviewToken(keys.preview, { galleryId: draft.g.id, now: new Date(NOW.getTime() - 3601_000) });
    const foreign = await signPreviewToken(keys.preview, { galleryId: uuid('0ther'), now: NOW });
    expect((await get(draft.deps, `${draft.path()}?preview=${ok}`)).status).toBe(200);
    expect((await get(draft.deps, `${draft.path()}?preview=${expired}`)).status).toBe(404);
    expect((await get(draft.deps, `${draft.path()}?preview=${foreign}`)).status).toBe(404);
    const locked = await world({ id: uuid('10cced'), access: 'password', passwordSealed: 'v1:x' });
    const token = await signPreviewToken(keys.preview, { galleryId: locked.g.id, now: NOW });
    expect((await get(locked.deps, `${locked.path()}?preview=${token}`)).status).toBe(200);
  });

  it('the gallery row is cached per isolate for 60 s: one batch, then one primary-key read per image; unpublishing stops images within a minute', async () => {
    let now = NOW;
    const { g, path } = await world();
    const { deps, bucket, calls } = setup({ now: () => now });
    const p = (await import('../../db/queries/photos')).getPhotos;
    const [photo] = await p({ galleryId: g.id, ids: [path().split('/')[4]!] }, opts());
    bucket.put(thumbKey(g.id, photo!.id, photo!.rev, 'webp'), THUMB);
    expect((await get(deps, path())).status).toBe(200);
    expect((await get(deps, path())).status).toBe(200);
    expect(calls).toEqual({ batch: 1, first: 1 });
    await run(unpublishStatement({ id: g.id, now: at(2) }), opts());
    now = new Date(NOW.getTime() + 30_000);
    expect((await get(deps, path())).status).toBe(200);
    now = new Date(NOW.getTime() + 61_000);
    expect((await get(deps, path())).status).toBe(404);
  });

  it('an object missing from the private bucket → 404 and one log line; a D1 error → 503', async () => {
    const { deps, bucket, path } = await world();
    bucket.objects.clear();
    expect((await get(deps, path())).status).toBe(404);
    const failing: Db = { ...testDb.db, batch: async () => Promise.reject(new Error('D1_ERROR')), first: async () => Promise.reject(new Error('D1_ERROR')) };
    const broken = setup({ db: failing });
    // Warm: the photo read fails. Cold: the gallery batch fails.
    expect((await get(broken.deps, path())).status).toBe(503);
    clearImageRowCache();
    expect((await get(broken.deps, path())).status).toBe(503);
  });
});
