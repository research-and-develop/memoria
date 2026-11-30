import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { all, first, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import type { Db, Statement } from '@repo/platform/ports';

import { getGallery } from '../../db/queries/galleries';
import { makeGallery, makeReadyPhotos, makeVisitor } from '../../testing/galleryHarness';
import { visitorRule, visitorWindowStart } from '../../proofing/limits';
import { proofRoute } from '../routes';
import { accessCookieName, deriveGalleryKeys, proofCookieName, signAccessCookie, signProofCookie, type GalleryKeys } from './access';
import { NO_CACHE, NO_MEDIA, type EdgeGalleryDeps } from './deps';
import { PROOF_MAX_STATEMENTS, handleProofRequest, type ProofResult } from './proof';

/**
 * `POST /g/<slug>/proof` on a test D1 (plan p07 Tests → proof.test.ts): the order of the checks, the
 * refusals, idempotent retries, the rate limit, and full flushes through every statement (S7.1).
 */
const ORIGIN = 'https://gallery.example.test';
const NOW = new Date();

let testDb: TestDb;
let keys: GalleryKeys;
beforeAll(async () => {
  testDb = await createTestDb();
  keys = await deriveGalleryKeys(new Uint8Array(32).fill(7));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const opts = () => ({ db: testDb.db });

/** A Db that records every statement the handler runs, per call. */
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

function setup(over: { keys?: GalleryKeys | null } = {}) {
  const { db, calls } = recordingDb(testDb.db);
  const deps: EdgeGalleryDeps = {
    db,
    media: NO_MEDIA,
    assets: async () => new Response('unused', { status: 404 }),
    cache: NO_CACHE,
    config: { mediaBaseUrl: null, keys: over.keys === undefined ? keys : over.keys, turnstileSiteKey: '', appName: 'Memoria', isDevelopment: false },
    now: () => NOW,
    waitUntil: () => {},
  };
  return { deps, calls };
}

type World = { galleryId: string; slug: string; photos: string[]; visitorId: string; favouritesId: string; rejectedId: string; cookie: string };

async function world(over: { photos?: number; settings?: Record<string, unknown>; submit?: boolean; hearts?: number[] } = {}): Promise<World> {
  const { id: galleryId, setId } = await makeGallery(testDb.db, 'Maria & Jonas');
  const photos = await makeReadyPhotos(testDb.db, galleryId, setId, over.photos ?? 4);
  if (over.settings) await run(statement('UPDATE galleries SET settings = json_patch(settings, ?) WHERE id = ?', [JSON.stringify(over.settings), galleryId]), opts());
  const visitor = await makeVisitor(testDb.db, galleryId, { hearts: (over.hearts ?? []).map((n) => photos[n]!), submit: over.submit });
  const slug = (await getGallery(galleryId, opts()))!.slug;
  const cookie = `${proofCookieName(galleryId)}=${await signProofCookie(keys.proof, { galleryId, visitorId: visitor.id })}`;
  return { galleryId, slug, photos, visitorId: visitor.id, favouritesId: visitor.favouritesId, rejectedId: visitor.rejectedId, cookie };
}

function post(slug: string, body: unknown, init: { cookie?: string; headers?: Record<string, string> } = {}) {
  return new Request(`${ORIGIN}/g/${slug}/proof`, {
    method: 'POST',
    headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}), ...init.headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function proof(s: ReturnType<typeof setup>, w: Pick<World, 'slug' | 'cookie'>, ops: unknown[], init: { cookie?: string; headers?: Record<string, string> } = {}) {
  const req = post(w.slug, { v: 1, ops }, { cookie: init.cookie ?? w.cookie, headers: init.headers });
  const route = proofRoute(new URL(req.url).pathname, req.method);
  if (!route) throw new Error('not the proof route');
  return handleProofRequest(req, route, s.deps);
}

const dataOf = async (res: Response) => ((await res.json()) as { data: ProofResult }).data;
const members = async (listId: string) =>
  (await all<{ photo_id: string }>(statement('SELECT photo_id FROM favorites WHERE list_id = ? ORDER BY photo_id', [listId]), opts())).map((r) => r.photo_id);
const rateRows = async () => (await all(statement('SELECT 1 FROM rate_limits'), opts())).length;
const heart = (photo: string, on = true) => ({ op: 'heart', photo, on });

describe('the order of the checks: nothing written until all pass', () => {
  it('cross-origin → 403 before any D1 call', async () => {
    const w = await world();
    const s = setup();
    const res = await proof(s, w, [heart(w.photos[0]!)], { headers: { 'sec-fetch-site': 'cross-site' } });
    expect(res.status).toBe(403);
    expect(s.calls).toEqual([]);
  });

  it('no mp_ cookie → 401 NOT_IDENTIFIED before any D1 call', async () => {
    const w = await world();
    const s = setup();
    const res = await proof(s, w, [heart(w.photos[0]!)], { cookie: 'mv=x' });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ errorCode: 'NOT_IDENTIFIED' });
    expect(s.calls).toEqual([]);
  });

  it("a tampered cookie, or another gallery's → 401 after one read, nothing counted or written", async () => {
    const w = await world();
    const other = await world();
    const at = w.cookie.length - 10;
    const tampered = `${w.cookie.slice(0, at)}${w.cookie[at] === 'A' ? 'B' : 'A'}${w.cookie.slice(at + 1)}`;
    for (const cookie of [tampered, `${proofCookieName(w.galleryId)}=${other.cookie.split('=')[1]}`]) {
      const s = setup();
      const res = await proof(s, w, [heart(w.photos[0]!)], { cookie });
      expect(res.status).toBe(401);
      expect(s.calls).toHaveLength(1);
    }
    expect(await rateRows()).toBe(0);
    expect(await members(w.favouritesId)).toEqual([]);
  });

  it.each([
    ['a draft', { unpublish: true }],
    ['proofing off', { settings: { proofing: { enabled: false } } }],
    ['a deleted gallery', { remove: true }],
  ])('%s → 404', async (_label, over) => {
    const w = await world({ settings: 'settings' in over ? over.settings : undefined });
    if ('unpublish' in over) await run(statement("UPDATE galleries SET status = 'draft', published_at = NULL WHERE id = ?", [w.galleryId]), opts());
    if ('remove' in over) await run(statement('UPDATE galleries SET deleted_at = ? WHERE id = ?', [NOW.toISOString(), w.galleryId]), opts());
    const res = await proof(setup(), w, [heart(w.photos[0]!)]);
    expect(res.status).toBe(404);
    expect(await rateRows()).toBe(0);
  });

  it('a password gallery: without a valid mg_ → 401 GALLERY_LOCKED; with it → 200', async () => {
    const w = await world();
    await run(statement("UPDATE galleries SET access = 'password', password_sealed = 'sealed', password_version = 2 WHERE id = ?", [w.galleryId]), opts());
    const locked = await proof(setup(), w, [heart(w.photos[0]!)]);
    expect(locked.status).toBe(401);
    expect(await locked.json()).toMatchObject({ errorCode: 'GALLERY_LOCKED' });
    const mg = await signAccessCookie(keys.access, { galleryId: w.galleryId, passwordVersion: 2, now: NOW });
    const open = await proof(setup(), w, [heart(w.photos[0]!)], { cookie: `${w.cookie}; ${accessCookieName(w.galleryId)}=${mg}` });
    expect(open.status).toBe(200);
  });

  it.each([
    ['not JSON', '{'],
    ['an unknown op', JSON.stringify({ v: 1, ops: [{ op: 'star', photo: '0b5a29ce-2e47-4085-9e66-d2ec04debf13', on: true }] })],
    ['over 8 KB', JSON.stringify({ v: 1, ops: [], pad: 'x'.repeat(9000) })],
  ])('%s → 400, nothing counted or written', async (_label, body) => {
    const w = await world();
    const req = post(w.slug, body, { cookie: w.cookie });
    const res = await handleProofRequest(req, { slug: w.slug }, setup().deps);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ errorCode: 'INVALID_PARAMS' });
    expect(await rateRows()).toBe(0);
  });

  it('the rate limit is counted before the write batch: the 121st flush in 10 minutes → 429 with Retry-After', async () => {
    const w = await world();
    const rule = visitorRule('proof', w.visitorId);
    await run(statement('INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, ?)', [rule.bucket, visitorWindowStart(NOW, rule.windowSeconds), rule.limit]), opts());
    const s = setup();
    const res = await proof(s, w, [heart(w.photos[0]!)]);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(s.calls).toHaveLength(2);
    expect(await members(w.favouritesId)).toEqual([]);
  });

  it('without the gallery keys → 503', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const w = await world();
    expect((await proof(setup({ keys: null }), w, [heart(w.photos[0]!)])).status).toBe(503);
  });
});

describe('hearts (favourites mode)', () => {
  it('apply, answer the counts, and a retried flush changes nothing', async () => {
    const w = await world();
    const ops = [heart(w.photos[0]!), heart(w.photos[1]!), heart(w.photos[2]!), heart(w.photos[2]!, false)];
    const s = setup();
    const res = await proof(s, w, ops);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await dataOf(res)).toEqual({ applied: 4, refused: [], counts: { favourites: 2, rejected: 0 } });
    expect(await members(w.favouritesId)).toEqual([w.photos[0]!, w.photos[1]!].sort());
    // gallery read, rate limit, ONE write batch
    expect(s.calls).toHaveLength(3);
    const again = await proof(setup(), w, ops);
    expect(await dataOf(again)).toEqual({ applied: 4, refused: [], counts: { favourites: 2, rejected: 0 } });
    expect(await members(w.favouritesId)).toEqual([w.photos[0]!, w.photos[1]!].sort());
  });

  it('a hidden, deleted or foreign photo → refused photo; the rest applies', async () => {
    const w = await world();
    const other = await world();
    await run(statement('UPDATE photos SET hidden = 1 WHERE id = ?', [w.photos[1]!]), opts());
    await run(statement("UPDATE photos SET status = 'deleted' WHERE id = ?", [w.photos[2]!]), opts());
    const res = await proof(setup(), w, [heart(w.photos[0]!), heart(w.photos[1]!), heart(w.photos[2]!), heart(other.photos[0]!)]);
    expect(await dataOf(res)).toEqual({
      applied: 1,
      refused: [
        { i: 1, reason: 'photo' },
        { i: 2, reason: 'photo' },
        { i: 3, reason: 'photo' },
      ],
      counts: { favourites: 1, rejected: 0 },
    });
    expect(await members(w.favouritesId)).toEqual([w.photos[0]!]);
  });

  it('a submitted selection → hearts and retouch refused locked; a named list still applies', async () => {
    const w = await world({ submit: true, hearts: [0] });
    const listId = crypto.randomUUID();
    await run(
      statement("INSERT INTO favorite_lists (id, gallery_id, visitor_id, kind, name) VALUES (?, ?, ?, 'named', 'Print wall')", [listId, w.galleryId, w.visitorId]),
      opts(),
    );
    const res = await proof(setup(), w, [
      heart(w.photos[1]!),
      heart(w.photos[0]!, false),
      { op: 'retouch', photo: w.photos[0]!, kind: 'skin', on: true },
      { op: 'list', list: listId, photo: w.photos[1]!, on: true },
    ]);
    expect(await dataOf(res)).toEqual({
      applied: 1,
      refused: [
        { i: 0, reason: 'locked' },
        { i: 1, reason: 'locked' },
        { i: 2, reason: 'locked' },
      ],
      counts: { favourites: 1, rejected: 0 },
    });
    expect(await members(w.favouritesId)).toEqual([w.photos[0]!]);
    expect(await members(listId)).toEqual([w.photos[1]!]);
    expect(await all(statement('SELECT 1 FROM retouch_requests'), opts())).toEqual([]);
  });

  it("another visitor's list → off, and nothing of theirs changes", async () => {
    const w = await world();
    const theirs = await makeVisitor(testDb.db, w.galleryId, { name: 'Ana' });
    const listId = crypto.randomUUID();
    await run(statement("INSERT INTO favorite_lists (id, gallery_id, visitor_id, kind, name) VALUES (?, ?, ?, 'named', 'Theirs')", [listId, w.galleryId, theirs.id]), opts());
    const res = await proof(setup(), w, [{ op: 'list', list: listId, photo: w.photos[0]!, on: true }]);
    expect(await dataOf(res)).toMatchObject({ applied: 0, refused: [{ i: 0, reason: 'off' }] });
    expect(await members(listId)).toEqual([]);
  });

  it('verdicts in favourites mode, and retouch with retouch off → off', async () => {
    const w = await world({ settings: { proofing: { retouch: false } } });
    const res = await proof(setup(), w, [
      { op: 'verdict', photo: w.photos[0]!, value: 'approve' },
      { op: 'retouch', photo: w.photos[0]!, kind: 'crop', on: true },
    ]);
    expect((await dataOf(res)).refused).toEqual([
      { i: 0, reason: 'off' },
      { i: 1, reason: 'off' },
    ]);
  });
});

describe('S7.1: full flushes through every statement on D1', () => {
  it('50 mixed changes in favourites mode: ≤ 12 statements of ≤ 100 parameters, each applied', async () => {
    const w = await world({ photos: 20, hearts: [10, 11, 12] });
    const listIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    for (const [n, id] of listIds.entries()) {
      await run(statement("INSERT INTO favorite_lists (id, gallery_id, visitor_id, kind, name) VALUES (?, ?, ?, 'named', ?)", [id, w.galleryId, w.visitorId, `L${n}`]), opts());
    }
    await run(statement('INSERT INTO favorites (list_id, photo_id, gallery_id) VALUES (?, ?, ?)', [listIds[0]!, w.photos[19]!, w.galleryId]), opts());
    await run(statement("INSERT INTO retouch_requests (visitor_id, photo_id, kind, gallery_id) VALUES (?, ?, 'brighter', ?)", [w.visitorId, w.photos[18]!, w.galleryId]), opts());
    const ops = [
      ...w.photos.slice(0, 10).map((p) => heart(p)),
      ...w.photos.slice(10, 13).map((p) => heart(p, false)),
      ...w.photos.slice(0, 12).map((p, n) => ({ op: 'list', list: listIds[n % 3]!, photo: p, on: true })),
      { op: 'list', list: listIds[0]!, photo: w.photos[19]!, on: false },
      ...w.photos.slice(0, 15).map((p, n) => ({ op: 'retouch', photo: p, kind: (['remove-object', 'black-white', 'brighter', 'crop', 'skin'] as const)[n % 5], on: true })),
      { op: 'retouch', photo: w.photos[18]!, kind: 'brighter', on: false },
      ...w.photos.slice(13, 21).map((p) => heart(p)),
    ];
    expect(ops).toHaveLength(49);
    const s = setup();
    const res = await proof(s, w, ops);
    expect(await dataOf(res)).toEqual({ applied: 49, refused: [], counts: { favourites: 17, rejected: 0 } });
    const writeBatch = s.calls.at(-1)!;
    expect(writeBatch.length).toBeLessThanOrEqual(PROOF_MAX_STATEMENTS);
    for (const st of writeBatch) expect(st.params.length).toBeLessThanOrEqual(100);
    expect((await members(w.favouritesId)).length).toBe(17);
    expect(await members(listIds[0]!)).toHaveLength(4);
    expect(await members(listIds[1]!)).toHaveLength(4);
    expect(await all(statement('SELECT 1 FROM retouch_requests'), opts())).toHaveLength(15);
  });

  it('approval mode: approve, reject and clear move photos between the two lists in one batch', async () => {
    const w = await world({ photos: 6, settings: { proofing: { mode: 'approval' } }, hearts: [2, 3] });
    await run(statement('INSERT INTO favorites (list_id, photo_id, gallery_id) VALUES (?, ?, ?)', [w.rejectedId, w.photos[4]!, w.galleryId]), opts());
    const res = await proof(setup(), w, [
      { op: 'verdict', photo: w.photos[0]!, value: 'approve' },
      { op: 'verdict', photo: w.photos[2]!, value: 'reject' },
      { op: 'verdict', photo: w.photos[3]!, value: 'none' },
      { op: 'verdict', photo: w.photos[4]!, value: 'approve' },
      heart(w.photos[5]!),
    ]);
    expect(await dataOf(res)).toEqual({ applied: 4, refused: [{ i: 4, reason: 'off' }], counts: { favourites: 2, rejected: 1 } });
    expect(await members(w.favouritesId)).toEqual([w.photos[0]!, w.photos[4]!].sort());
    expect(await members(w.rejectedId)).toEqual([w.photos[2]!]);
  });

  it('the lists read uses the gallery index; the photo read the primary key', async () => {
    const w = await world();
    const plan = async (sql: string, params: Statement['params']) =>
      (await all<{ detail: string }>(statement(`EXPLAIN QUERY PLAN ${sql}`, [...params]), opts())).map((r) => r.detail).join(' | ');
    const s = setup();
    await proof(s, w, [heart(w.photos[0]!)]);
    const [photos, lists] = s.calls.at(-1)!;
    expect(await plan(photos!.sql, photos!.params)).toMatch(/USING (INTEGER )?PRIMARY KEY|USING INDEX sqlite_autoindex_photos|USING INDEX uq_photos_id_gallery/);
    expect(await plan(lists!.sql, lists!.params)).toMatch(/ix_favorite_lists_gallery|uq_favorite_lists_system/);
    expect(await first(statement('SELECT 1 AS ok'), opts())).toEqual({ ok: 1 });
  });
});
