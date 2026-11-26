import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { getGallery } from '@/lib/db/queries/galleries';
import { listSets } from '@/lib/db/queries/photo_sets';
import { makeGallery, makeReadyPhotos } from '@/lib/testing/galleryHarness';
import { adminCookie, jsonRequest, params } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const { POST } = await import('./route');
const { GET: TIMES } = await import('../[setId]/capture-times/route');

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

const split = (galleryId: string, body: unknown) => POST(jsonRequest(`/api/admin/galleries/${galleryId}/sets/split`, body, { cookie }), params({ id: galleryId }));
const at = (hhmm: string) => `2026-09-14T${hhmm}:00`;

/** Ready photos in a set at these capture times (null = none). */
async function photosAt(galleryId: string, setId: string, times: (string | null)[]) {
  for (const t of times) await makeReadyPhotos(testDb.db, galleryId, setId, 1, t ? { takenAt: t, takenKey: t } : {});
}
const setOf = async () =>
  new Map((await all<{ set_id: string; taken_key: string }>(statement('SELECT set_id, taken_key FROM photos ORDER BY taken_key'), db())).map((r) => [r.taken_key, r.set_id]));

describe('POST /api/admin/galleries/[id]/sets/split', () => {
  it('moves each later capture-time group into a new set in one batch; untimed photos stay; counts and the cache key follow', async () => {
    const g = await makeGallery(testDb.db);
    await photosAt(g.id, g.setId, [at('14:00'), at('14:05'), at('16:00'), at('16:10'), at('19:30'), null]);
    const before = (await getGallery(g.id, db()))!.content_version;
    const res = await split(g.id, {
      sourceSetId: g.setId,
      expect: { count: 6, maxTakenKey: '~' },
      groups: [
        { name: 'Party', from: at('16:00') },
        { name: 'Night', from: at('19:30') },
      ],
    });
    expect(res.status).toBe(201);
    const { sets } = ((await res.json()) as { data: { sets: { id: string; name: string }[] } }).data;
    expect(sets.map((s) => s.name)).toEqual(['Party', 'Night']);
    const where = await setOf();
    expect([where.get(at('14:00')), where.get(at('14:05')), where.get('~')]).toEqual([g.setId, g.setId, g.setId]);
    expect([where.get(at('16:00')), where.get(at('16:10'))]).toEqual([sets[0]!.id, sets[0]!.id]);
    expect(where.get(at('19:30'))).toBe(sets[1]!.id);
    expect((await listSets(g.id, db())).map((s) => [s.name, s.photo_count])).toEqual([
      ['Photos', 3],
      ['Party', 2],
      ['Night', 1],
    ]);
    expect((await getGallery(g.id, db()))!.content_version).toBe(before + 1);
  });

  it.each([
    ['a photo arrived meanwhile (the count differs)', { count: 3, maxTakenKey: at('16:00') }],
    ['the last capture time differs', { count: 4, maxTakenKey: at('15:00') }],
  ])('%s → 409 SPLIT_STALE, nothing written', async (_label, expect_) => {
    const g = await makeGallery(testDb.db);
    await photosAt(g.id, g.setId, [at('14:00'), at('14:05'), at('16:00'), at('16:10')]);
    const res = await split(g.id, { sourceSetId: g.setId, expect: expect_, groups: [{ name: 'Party', from: at('16:00') }] });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ errorCode: 'SPLIT_STALE' });
    expect(await listSets(g.id, db())).toHaveLength(1);
    expect(new Set((await setOf()).values())).toEqual(new Set([g.setId]));
  });

  it('a split that would pass 50 sets → 409 TOO_MANY_SETS, nothing written', async () => {
    const g = await makeGallery(testDb.db);
    await photosAt(g.id, g.setId, [at('14:00'), at('16:00')]);
    for (let i = 0; i < 49; i++) await testDb.db.run(statement("INSERT INTO photo_sets (id, gallery_id, name, position) VALUES (?, ?, ?, ?)", [crypto.randomUUID(), g.id, `S${i}`, i + 1]));
    const res = await split(g.id, { sourceSetId: g.setId, expect: { count: 2, maxTakenKey: at('16:00') }, groups: [{ name: 'Party', from: at('16:00') }] });
    expect(await res.json()).toMatchObject({ errorCode: 'TOO_MANY_SETS' });
    expect(await listSets(g.id, db())).toHaveLength(50);
  });

  it.each([
    [{ sourceSetId: 'nope' }, 'sourceSetId'],
    [{ expect: { count: 0, maxTakenKey: '~' } }, 'expect'],
    [{ groups: [] }, 'groups'],
    [{ groups: [{ name: 'B', from: at('16:00') }, { name: 'A', from: at('15:00') }] }, 'groups'],
    [{ groups: Array.from({ length: 12 }, (_, i) => ({ name: `G${i}`, from: at(`1${i % 10}:0${Math.floor(i / 10)}`) })) }, 'groups'],
  ])('%j → 400 on %s', async (over, field) => {
    const g = await makeGallery(testDb.db);
    const body = { sourceSetId: g.setId, expect: { count: 2, maxTakenKey: '~' }, groups: [{ name: 'Party', from: at('16:00') }], ...over };
    const res = await split(g.id, body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { details: { field: string } }).details.field).toBe(field);
  });

  it('a set of another gallery → 404', async () => {
    const g = await makeGallery(testDb.db);
    const other = await makeGallery(testDb.db, 'Other');
    const res = await split(g.id, { sourceSetId: other.setId, expect: { count: 1, maxTakenKey: '~' }, groups: [{ name: 'X', from: at('16:00') }] });
    expect(res.status).toBe(404);
  });

  it('GET capture-times: the ready photos’ keys in order, the count and the highest key (the guard the client sends back)', async () => {
    const g = await makeGallery(testDb.db);
    await photosAt(g.id, g.setId, [at('16:00'), null, at('14:00')]);
    const res = await TIMES(jsonRequest(`/api/admin/galleries/${g.id}/sets/${g.setId}/capture-times`, undefined, { cookie }), params({ id: g.id, setId: g.setId }));
    expect(((await res.json()) as { data: unknown }).data).toEqual({ keys: [at('14:00'), at('16:00'), '~'], count: 3, maxTakenKey: '~', tooMany: false });
  });
});
