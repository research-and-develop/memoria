import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { all, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { getGallery, publishStatement } from '@/lib/db/queries/galleries';
import {
  VISITOR_COOKIE,
  accessCookieName,
  deriveGalleryKeys,
  mintVisitorCookie,
  proofCookieName,
  signAccessCookie,
  signProofCookie,
  verifyProofCookie,
  type GalleryKeys,
} from '@/lib/edge/gallery/access';
import { makeGallery, makeVisitor } from '@/lib/testing/galleryHarness';
import { atFixedTime, jsonRequest, params } from '@/lib/testing/routeHarness';

const turnstile = vi.hoisted(() => ({ result: { ok: true } as { ok: boolean; reason?: string }, calls: [] as { action: string }[] }));
vi.mock('@/lib/turnstile/verify', () => ({
  verifyTurnstile: vi.fn(async (input: { action: string }) => {
    turnstile.calls.push({ action: input.action });
    return turnstile.result;
  }),
}));

const { POST, PATCH } = await import('./route');

/**
 * Who you are (plan p07 D7.3, D7.5, D7.23): identify's order with nothing written before Turnstile
 * passes, the four modes, the cookie, the daily cap; the PATCH through `requireVisitor`.
 */
const SECRET = new Uint8Array(32).fill(9);
const SECRET_B64 = btoa(String.fromCharCode(...SECRET));

let testDb: TestDb;
let keys: GalleryKeys;
beforeAll(async () => {
  testDb = await createTestDb();
  keys = await deriveGalleryKeys(SECRET);
});
beforeEach(() => {
  useTestPlatform({ db: testDb.db, env: { SETTINGS_ENCRYPTION_KEY: SECRET_B64, TURNSTILE_SECRET_KEY: 's', HASH_SALT: 'salt' } });
  turnstile.result = { ok: true };
  turnstile.calls = [];
});
afterEach(async () => {
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const opts = () => ({ db: testDb.db });

async function gallery(over: { publish?: boolean; settings?: Record<string, unknown>; password?: boolean; sharing?: boolean } = {}) {
  const { id } = await makeGallery(testDb.db, 'Maria & Jonas');
  if (over.sharing) await run(statement("UPDATE galleries SET purpose = 'sharing' WHERE id = ?", [id]), opts());
  if (over.publish !== false) await run(publishStatement({ id, now: new Date().toISOString() }), opts());
  if (over.settings) await run(statement('UPDATE galleries SET settings = json_patch(settings, ?) WHERE id = ?', [JSON.stringify(over.settings), id]), opts());
  if (over.password) await run(statement("UPDATE galleries SET access = 'password', password_sealed = 'sealed' WHERE id = ?", [id]), opts());
  return { id, slug: (await getGallery(id, opts()))!.slug };
}

const identify = (slug: string, body: Record<string, unknown>, init: { cookie?: string; headers?: Record<string, string>; ip?: string } = {}) =>
  POST(
    jsonRequest(`/api/g/${slug}/visitor`, { turnstileToken: 't', ...body }, { cookie: init.cookie, headers: { 'cf-connecting-ip': init.ip ?? '203.0.113.7', ...init.headers } }),
    params({ slug }),
  );

const patch = (slug: string, body: Record<string, unknown>, cookie?: string, headers: Record<string, string> = {}) =>
  PATCH(jsonRequest(`/api/g/${slug}/visitor`, body, { method: 'PATCH', cookie, headers }), params({ slug }));

const visitors = () => all<{ id: string; name: string | null; email: string | null; mv_id: string | null }>(statement('SELECT id, name, email, mv_id FROM visitors'), opts());
const lists = () => all<{ visitor_id: string; kind: string }>(statement('SELECT visitor_id, kind FROM favorite_lists ORDER BY kind'), opts());

describe('POST /api/g/[slug]/visitor (identify)', () => {
  it('makes one visitor and two lists, sets mp_ (Path=/, HttpOnly, SameSite=Lax, 1 year) and answers the state', async () => {
    const g = await gallery();
    const res = await identify(g.slug, { name: '  Ma‮ria ', email: 'maria@example.com' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      data: {
        me: { name: 'Maria', email: 'maria@example.com', selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null }, favourites: [], rejected: [], lists: [], retouch: {} },
      },
    });
    const [v] = await visitors();
    expect(v).toMatchObject({ name: 'Maria', email: 'maria@example.com', mv_id: null });
    expect(await lists()).toEqual([
      { visitor_id: v!.id, kind: 'favourites' },
      { visitor_id: v!.id, kind: 'rejected' },
    ]);
    const [cookie] = res.headers.getSetCookie();
    expect(cookie).toMatch(new RegExp(`^${proofCookieName(g.id)}=v1\\.[0-9a-f-]{36}\\.[A-Za-z0-9_-]{43}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax$`));
    expect(await verifyProofCookie(keys.proof, cookie!.split(';')[0]!.split('=')[1]!, { galleryId: g.id })).toBe(v!.id);
    expect(turnstile.calls).toEqual([{ action: 'gallery-proof' }]);
  });

  it('records the mv id when that cookie is valid', async () => {
    const g = await gallery();
    const mv = await mintVisitorCookie(keys.visitor);
    await identify(g.slug, { name: 'Maria' }, { cookie: `${VISITOR_COOKIE}=${mv}` });
    expect((await visitors())[0]?.mv_id).toBe(mv.split('.')[1]);
  });

  it.each([
    ['none: only the token', { identify: 'none' }, {}, { name: null, email: null }],
    ['email: email required, name optional', { identify: 'email' }, { email: 'm@example.com' }, { name: null, email: 'm@example.com' }],
    ['either: an email', { identify: 'either' }, { contact: 'm@example.com' }, { name: null, email: 'm@example.com' }],
    ['either: a name', { identify: 'either' }, { contact: 'Maria' }, { name: 'Maria', email: null }],
  ])('the modes (D7.23) — %s', async (_label, settings, body, stored) => {
    const g = await gallery({ settings });
    expect((await identify(g.slug, body)).status).toBe(200);
    expect((await visitors())[0]).toMatchObject(stored);
  });

  it.each([
    ['name mode without a name', {}, {}, 'INVALID_PARAMS'],
    ['a name of 61 characters', {}, { name: 'a'.repeat(61) }, 'INVALID_PARAMS'],
    ['either with an @ that is no email', { identify: 'either' }, { contact: 'maria@' }, 'INVALID_EMAIL'],
    ['email mode with a bad email', { identify: 'email' }, { email: 'nope' }, 'INVALID_EMAIL'],
  ])('%s → 400 %s before Turnstile, nothing written', async (_label, settings, body, code) => {
    const g = await gallery({ settings });
    const res = await identify(g.slug, body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ errorCode: code });
    expect(turnstile.calls).toEqual([]);
    expect(await visitors()).toEqual([]);
  });

  it('cross-origin → 403 before anything is counted', async () => {
    const g = await gallery();
    const res = await identify(g.slug, { name: 'Maria' }, { headers: { 'sec-fetch-site': 'cross-site' } });
    expect(res.status).toBe(403);
    expect(await all(statement('SELECT 1 FROM rate_limits'), opts())).toEqual([]);
  });

  it.each([
    ['a draft (a preview link creates no visitor)', { publish: false }],
    ['proofing off (and a selection gallery downloads nothing by default)', { settings: { proofing: { enabled: false } } }],
    ['a sharing gallery with downloads off', { sharing: true, settings: { downloads: { mode: 'off' } } }],
  ])('%s → 404, Turnstile not called', async (_label, over) => {
    const g = await gallery(over);
    expect((await identify(g.slug, { name: 'Maria' })).status).toBe(404);
    expect(turnstile.calls).toEqual([]);
    expect(await visitors()).toEqual([]);
  });

  it.each([
    ['a sharing gallery (no hearts; downloads in full by default)', { sharing: true }],
    ['a selection gallery with proofing off and web-size downloads', { settings: { proofing: { enabled: false }, downloads: { mode: 'web' } } }],
  ])('p09 D9.4: %s takes a visitor (one identity for hearts and downloads)', async (_label, over) => {
    const g = await gallery(over);
    expect((await identify(g.slug, { name: 'Maria' })).status).toBe(200);
    expect(await visitors()).toHaveLength(1);
  });

  it('Turnstile failing → 403, nothing written', async () => {
    const g = await gallery();
    turnstile.result = { ok: false, reason: 'rejected' };
    const res = await identify(g.slug, { name: 'Maria' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ errorCode: 'TURNSTILE_FAILED' });
    expect(await visitors()).toEqual([]);
  });

  it('a password gallery without mg_ → 401 GALLERY_LOCKED; with it → 200', async () => {
    const g = await gallery({ password: true });
    const locked = await identify(g.slug, { name: 'Maria' });
    expect(locked.status).toBe(401);
    expect(await locked.json()).toMatchObject({ errorCode: 'GALLERY_LOCKED' });
    const mg = await signAccessCookie(keys.access, { galleryId: g.id, passwordVersion: 1, now: new Date() });
    expect((await identify(g.slug, { name: 'Maria' }, { cookie: `${accessCookieName(g.id)}=${mg}` })).status).toBe(200);
  });

  it('the per-IP counter: the 21st in an hour → 429 before Turnstile', async () => {
    const g = await gallery();
    await atFixedTime(async () => {
      for (let i = 0; i < 20; i++) expect((await identify(g.slug, { name: 'Maria' })).status).toBe(200);
      const calls = turnstile.calls.length;
      expect((await identify(g.slug, { name: 'Maria' })).status).toBe(429);
      expect(turnstile.calls).toHaveLength(calls);
    });
  });

  it('the daily gallery cap: 500 visitors in 24 h → 429', async () => {
    const g = await gallery();
    await run(
      statement(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
         INSERT INTO visitors (id, gallery_id, name, created_at, updated_at)
         SELECT printf('00000000-0000-4000-8000-%012d', i), ?, 'Guest', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM n`,
        [g.id],
      ),
      opts(),
    );
    const res = await identify(g.slug, { name: 'Maria' });
    expect(res.status).toBe(429);
    expect((await visitors()).length).toBe(500);
  });
});

describe('PATCH /api/g/[slug]/visitor (asked again, D7.23)', () => {
  async function identified(settings?: Record<string, unknown>) {
    const g = await gallery({ settings });
    const v = await makeVisitor(testDb.db, g.id, { name: 'Maria', email: null });
    const cookie = `${proofCookieName(g.id)}=${await signProofCookie(keys.proof, { galleryId: g.id, visitorId: v.id })}`;
    return { ...g, visitorId: v.id, cookie };
  }

  it('fills what the gallery now asks; a missing value keeps the stored one', async () => {
    const w = await identified({ identify: 'email' });
    const res = await patch(w.slug, { email: 'maria@example.com' }, w.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { name: 'Maria', email: 'maria@example.com' } });
    expect((await visitors())[0]).toMatchObject({ name: 'Maria', email: 'maria@example.com' });
  });

  it('requireVisitor: cross-origin → 403; no or a foreign mp_ → 401 NOT_IDENTIFIED; proofing off → 404', async () => {
    const w = await identified();
    expect((await patch(w.slug, { name: 'X' }, w.cookie, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    const none = await patch(w.slug, { name: 'X' });
    expect(none.status).toBe(401);
    expect(await none.json()).toMatchObject({ errorCode: 'NOT_IDENTIFIED' });
    const other = await identified();
    expect((await patch(w.slug, { name: 'X' }, `${proofCookieName(w.id)}=${other.cookie.split('=')[1]}`)).status).toBe(401);
    await run(statement('UPDATE galleries SET settings = json_patch(settings, ?) WHERE id = ?', [JSON.stringify({ proofing: { enabled: false } }), w.id]), opts());
    expect((await patch(w.slug, { name: 'X' }, w.cookie)).status).toBe(404);
    expect((await visitors()).find((v) => v.id === w.visitorId)?.name).toBe('Maria');
  });

  it('a password gallery needs mg_ too', async () => {
    const w = await identified();
    await run(statement("UPDATE galleries SET access = 'password', password_sealed = 'sealed' WHERE id = ?", [w.id]), opts());
    const res = await patch(w.slug, { name: 'X' }, w.cookie);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ errorCode: 'GALLERY_LOCKED' });
  });

  it('the identity rule: 20 an hour per visitor → 429', async () => {
    const w = await identified();
    await atFixedTime(async () => {
      for (let i = 0; i < 20; i++) expect((await patch(w.slug, { name: `Maria ${i}` }, w.cookie)).status).toBe(200);
      expect((await patch(w.slug, { name: 'Maria' }, w.cookie)).status).toBe(429);
    });
  });
});
