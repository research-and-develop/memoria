import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { getGallery } from '@/lib/db/queries/galleries';
import { insertSetStatement } from '@/lib/db/queries/photo_sets';
import { gallerySettingsOf } from '@/lib/galleries/galleries';
import { makeGallery, makeReadyPhotos } from '@/lib/testing/galleryHarness';
import { adminCookie, jsonRequest, params } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const { POST } = await import('./route');
const { PATCH } = await import('../../route');

let testDb: TestDb;
let passwordHash: string;
let cookie: string;
const db = () => ({ db: testDb.db });

beforeAll(async () => {
  testDb = await createTestDb();
  passwordHash = await hashPassword('a-long-test-password-123', 1_000);
});
beforeEach(async () => {
  useTestPlatform({ db: testDb.db, env: { ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: passwordHash, HASH_SALT: 'salt', TOTP_ENCRYPTION_KEY: TEST_TOTP_KEY_B64 } });
  cookie = await adminCookie(passwordHash, testDb.db);
});
afterEach(async () => {
  await flushDeferred();
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const drop = (galleryId: string, body: unknown) => POST(jsonRequest(`/api/admin/galleries/${galleryId}/photos/order`, body, { cookie }), params({ id: galleryId }));
const patch = (galleryId: string, body: unknown) => PATCH(jsonRequest(`/api/admin/galleries/${galleryId}`, body, { cookie, method: 'PATCH' }), params({ id: galleryId }));

/** A set's photos in the order every list reads them (`sort_key`), with their keys. */
const rows = (setId: string) => all<{ id: string; sort_key: string }>(statement('SELECT id, sort_key FROM photos WHERE set_id = ? ORDER BY sort_key', [setId]), db());
const order = async (setId: string) => (await rows(setId)).map((r) => r.id);
const version = async (id: string) => (await getGallery(id, db()))!.content_version;
const sortOf = async (id: string) => gallerySettingsOf((await getGallery(id, db()))!).sort;

/** A gallery with five ready photos in filename order: [p0 … p4]. */
async function fiveInOrder(sort: 'filename' | 'custom' = 'filename') {
  const g = await makeGallery(testDb.db);
  const p = await makeReadyPhotos(testDb.db, g.id, g.setId, 5);
  expect(await order(g.setId)).toEqual(p);
  if (sort === 'custom') expect((await patch(g.id, { sort: 'custom' })).status).toBe(200);
  return { ...g, p };
}

describe('POST /api/admin/galleries/[id]/photos/order', () => {
  it('Custom: only the moved photos’ keys change; the order follows; the cache key moves once', async () => {
    const { id, setId, p } = await fiveInOrder('custom');
    const before = new Map((await rows(setId)).map((r) => [r.id, r.sort_key]));
    const v = await version(id);
    const res = await drop(id, { setId, ids: [p[4], p[3]], after: p[0], before: p[1] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { switched: false } });
    expect(await order(setId)).toEqual([p[0], p[4], p[3], p[1], p[2]]);
    const now = new Map((await rows(setId)).map((r) => [r.id, r.sort_key]));
    for (const unmoved of [p[0], p[1], p[2]]) expect(now.get(unmoved!)).toBe(before.get(unmoved!));
    expect(await version(id)).toBe(v + 1);
  });

  it.each([
    ['to the start', { after: null, beforeIndex: 0 }, (p: string[]) => [p[3], p[0], p[1], p[2], p[4]]],
    ['to the end', { afterIndex: 4, before: null }, (p: string[]) => [p[0], p[1], p[2], p[4], p[3]]],
  ])('Custom: %s', async (_label, where, expected) => {
    const { id, setId, p } = await fiveInOrder('custom');
    const body = {
      setId,
      ids: [p[3]],
      after: 'afterIndex' in where ? p[where.afterIndex] : null,
      before: 'beforeIndex' in where ? p[where.beforeIndex] : null,
    };
    expect((await drop(id, body)).status).toBe(200);
    expect(await order(setId)).toEqual(expected(p));
  });

  it('toEnd: after the set’s last photo, found by the server (the screen may not have loaded it)', async () => {
    const { id, setId, p } = await fiveInOrder('custom');
    expect((await drop(id, { setId, ids: [p[1], p[0]], toEnd: true })).status).toBe(200);
    expect(await order(setId)).toEqual([p[2], p[3], p[4], p[1], p[0]]);
    // Already at the end: nothing between the last photo and "the end", so it simply stays.
    expect((await drop(id, { setId, ids: [p[0]], toEnd: true })).status).toBe(200);
    expect(await order(setId)).toEqual([p[2], p[3], p[4], p[1], p[0]]);
  });

  it('Custom: a drop at the end stays before photos uploaded later; new uploads go to the end, by filename', async () => {
    const { id, setId, p } = await fiveInOrder('custom');
    await drop(id, { setId, ids: [p[0]], after: p[4], before: null });
    const later = await makeReadyPhotos(testDb.db, id, setId, 2);
    expect(await order(setId)).toEqual([p[1], p[2], p[3], p[4], p[0], ...later]);
  });

  it('Filename order: a drop switches the gallery to Custom, keeps every other set’s order, and moves the cache key', async () => {
    const { id, setId, p } = await fiveInOrder();
    const other = crypto.randomUUID();
    await run(insertSetStatement({ id: other, galleryId: id, name: 'Party', now: new Date().toISOString() }), db());
    const q = await makeReadyPhotos(testDb.db, id, other, 3);
    const v = await version(id);
    const res = await drop(id, { setId, ids: [p[2]], after: null, before: p[0] });
    expect(await res.json()).toEqual({ data: { switched: true } });
    expect(await sortOf(id)).toBe('custom');
    expect(await order(setId)).toEqual([p[2], p[0], p[1], p[3], p[4]]);
    expect(await order(other)).toEqual(q);
    // Every key is renumbered `c|<place>|<id>`, so uploads (`d|…`) land after them.
    for (const r of [...(await rows(setId)), ...(await rows(other))]) expect(r.sort_key).toMatch(/^c\|\d{6}\|/);
    expect(await version(id)).toBe(v + 1);
  });

  it('Settings → Order: Custom keeps the current order; Filename again restores it; each moves the cache key', async () => {
    const { id, setId, p } = await fiveInOrder();
    let v = await version(id);
    expect((await patch(id, { sort: 'custom' })).status).toBe(200);
    expect(await order(setId)).toEqual(p);
    expect(await version(id)).toBe(++v);
    await drop(id, { setId, ids: [p[0]], after: p[4], before: null });
    expect(await version(id)).toBe(++v);
    expect((await patch(id, { sort: 'filename' })).status).toBe(200);
    expect(await order(setId)).toEqual(p);
    expect(await version(id)).toBe(++v);
  });

  it('no short key between the neighbours: the set is renumbered with the drop applied', async () => {
    const { id, setId, p } = await fiveInOrder('custom');
    // Two neighbours sharing a 140-character start (still between p0 and p3): no key within RANK_MAX fits.
    const long = `c|000002${'x'.repeat(130)}`;
    await run(statement('UPDATE photos SET sort_key = ? WHERE id = ?', [`${long}a|${p[1]}`, p[1]!]), db());
    await run(statement('UPDATE photos SET sort_key = ? WHERE id = ?', [`${long}b|${p[2]}`, p[2]!]), db());
    expect(await order(setId)).toEqual(p);
    expect((await drop(id, { setId, ids: [p[4]], after: p[1], before: p[2] })).status).toBe(200);
    expect(await order(setId)).toEqual([p[0], p[1], p[4], p[2], p[3]]);
    expect((await rows(setId)).map((r) => r.sort_key)).toEqual([p[0], p[1], p[4], p[2], p[3]].map((x, i) => `c|00000${i + 1}|${x}`));
  });

  it.each([
    ['a photo now sits between the neighbours', (p: string[]) => ({ ids: [p[4]], after: p[0], before: p[2] })],
    ['the neighbours swapped', (p: string[]) => ({ ids: [p[4]], after: p[2], before: p[1] })],
    ['the start is not the start any more', (p: string[]) => ({ ids: [p[4]], after: null, before: p[1] })],
  ])('a stale drop (%s) → 409 ORDER_STALE; nothing written, the cache key stays', async (_label, body) => {
    for (const sort of ['custom', 'filename'] as const) {
      const { id, setId, p } = await fiveInOrder(sort);
      const keys = await rows(setId);
      const v = await version(id);
      const res = await drop(id, { setId, ...body(p) });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ errorCode: 'ORDER_STALE' });
      expect(await rows(setId)).toEqual(keys);
      expect(await version(id)).toBe(v);
      expect(await sortOf(id)).toBe(sort);
      await testDb.reset();
      cookie = await adminCookie(passwordHash, testDb.db);
    }
  });

  it('a neighbour of another set → 409; a set of another gallery → 404', async () => {
    const { id, setId, p } = await fiveInOrder('custom');
    const other = await makeGallery(testDb.db, 'Other');
    const [stranger] = await makeReadyPhotos(testDb.db, other.id, other.setId, 1);
    expect((await drop(id, { setId, ids: [p[0]], after: stranger, before: null })).status).toBe(409);
    expect((await drop(id, { setId: other.setId, ids: [p[0]], after: null, before: null })).status).toBe(404);
  });

  it.each([
    [{ setId: 'nope' }, 'setId'],
    [{ ids: [] }, 'ids'],
    [{ ids: ['not-a-uuid'] }, 'ids'],
    [{ ids: Array.from({ length: 91 }, () => crypto.randomUUID()) }, 'ids'],
    [{ after: 'x' }, 'after'],
    [{ moveAfterOneself: true }, 'after'],
    [{ toEnd: true }, 'toEnd'],
    [{ toEnd: 'yes', after: null, before: null }, 'toEnd'],
  ])('%j → 400 on %s', async (over, field) => {
    const { id, setId, p } = await fiveInOrder('custom');
    const body: Record<string, unknown> = { setId, ids: [p[1]], after: p[0], before: p[2], ...over };
    if ('moveAfterOneself' in over) body.after = p[1];
    const res = await drop(id, body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { details: { field: string } }).details.field).toBe(field);
  });
});
