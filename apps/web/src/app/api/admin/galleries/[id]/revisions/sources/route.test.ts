import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { first, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { verifyBlobToken } from '@repo/platform/blobToken';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { getGallery } from '@/lib/db/queries/galleries';
import { getPhotos } from '@/lib/db/queries/photos';
import { gallerySettingsOf } from '@/lib/galleries/galleries';
import { photoKeys } from '@/lib/galleries/keys';
import { makeGallery, makeReadyPhotos } from '@/lib/testing/galleryHarness';
import { adminCookie, jsonRequest, params } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const sources = await import('./route');
const stale = await import('../stale/route');
const processing = await import('../../processing/route');

/** Reprocess, the server side (plan p05 M5, T5.13b, D5.30, open question 19): stale, sources, the profile switch. */
let testDb: TestDb;
let passwordHash: string;
let cookie: string;
const db = () => ({ db: testDb.db });
const SECRET = 'test-media-dev-signing-secret-0123456789';

beforeAll(async () => {
  testDb = await createTestDb();
  passwordHash = await hashPassword('a-long-test-password-123', 1_000);
});
beforeEach(async () => {
  useTestPlatform({
    db: testDb.db,
    env: { ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: passwordHash, HASH_SALT: 'salt', TOTP_ENCRYPTION_KEY: TEST_TOTP_KEY_B64, NEXTJS_ENV: 'development', MEDIA_DEV_SIGNING_SECRET: SECRET },
  });
  cookie = await adminCookie(passwordHash, testDb.db);
});
afterEach(async () => {
  await flushDeferred();
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

async function world(count = 3) {
  const g = await makeGallery(testDb.db);
  return { id: g.id, photos: await makeReadyPhotos(testDb.db, g.id, g.setId, count) };
}
const profileIdOf = async (galleryId: string) => gallerySettingsOf((await getGallery(galleryId, db()))!).processing.id!;
const getStale = async (galleryId: string) =>
  ((await (await stale.GET(jsonRequest(`/api/admin/galleries/${galleryId}/revisions/stale`, undefined, { method: 'GET', cookie }), params({ id: galleryId }))).json()) as {
    data: { profileId: string | null; photoIds: string[] };
  }).data;
const postSources = (galleryId: string, photoIds: unknown) => sources.POST(jsonRequest(`/api/admin/galleries/${galleryId}/revisions/sources`, { photoIds }, { cookie }), params({ id: galleryId }));
const patch = (galleryId: string, body: unknown) => processing.PATCH(jsonRequest(`/api/admin/galleries/${galleryId}/processing`, body, { method: 'PATCH', cookie }), params({ id: galleryId }));

describe('GET …/revisions/stale', () => {
  it('the ready photos made with another profile than the gallery’s', async () => {
    const w = await world();
    const profileId = await profileIdOf(w.id);
    // One photo already made with the current profile; one deleted.
    await run(statement(`UPDATE photos SET processing = json_set(processing, '$.id', ?) WHERE id = ?`, [profileId, w.photos[0]!]), db());
    await run(statement(`UPDATE photos SET status = 'deleted' WHERE id = ?`, [w.photos[1]!]), db());
    expect(await getStale(w.id)).toEqual({ profileId, photoIds: [w.photos[2]] });
  });
});

describe('POST …/revisions/sources', () => {
  it('a 600 s presigned GET of each ready original of THIS gallery, with its rev; others are left out', async () => {
    const w = await world(2);
    const other = await world(1);
    await run(statement(`UPDATE photos SET status = 'deleted' WHERE id = ?`, [w.photos[1]!]), db());
    await run(statement(`UPDATE photos SET original_rev = 'edit2345' WHERE id = ?`, [w.photos[0]!]), db());
    const res = await postSources(w.id, [w.photos[0], w.photos[1], other.photos[0]]);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const { data } = (await res.json()) as { data: { photoId: string; baseRev: string; setId: string; filename: string; url: string }[] };
    expect(data.map((d) => d.photoId)).toEqual([w.photos[0]]);
    expect(data[0]).toMatchObject({ baseRev: 'abcd2345', contentType: 'image/jpeg' });
    const token = await verifyBlobToken(new URL(data[0]!.url, 'http://x').searchParams.get('t'), SECRET, Math.floor(Date.now() / 1000));
    const [row] = await getPhotos({ galleryId: w.id, ids: [w.photos[0]!] }, db());
    expect(token).toMatchObject({ op: 'get', b: 'o', key: photoKeys(row!).original });
    expect(token!.key).toContain('/edit2345/original.jpg');
    expect(token!.exp - Math.floor(Date.now() / 1000)).toBeGreaterThan(590);
  });

  it.each([[[]], [Array.from({ length: 11 }, () => crypto.randomUUID())], [['not-a-uuid']]])('refuses %j (400)', async (ids) => {
    const w = await world(1);
    expect((await postSources(w.id, ids)).status).toBe(400);
  });

  it('no session → 401', async () => {
    const w = await world(1);
    const res = await sources.POST(jsonRequest(`/api/admin/galleries/${w.id}/revisions/sources`, { photoIds: w.photos }, { cookie: '' }), params({ id: w.id }));
    expect(res.status).toBe(401);
  });
});

describe('PATCH …/processing', () => {
  it('a new size: a new profile id, the rest kept, the version bumped, audited; every photo is then stale', async () => {
    const w = await world(2);
    const before = (await getGallery(w.id, db()))!;
    const old = gallerySettingsOf(before).processing;
    const res = await patch(w.id, { display: { longEdge: 2560, quality: 85 } });
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: { profileId: string } };
    const after = (await getGallery(w.id, db()))!;
    expect(gallerySettingsOf(after).processing).toEqual({ id: data.profileId, display: { longEdge: 2560, quality: 85 }, thumb: old.thumb, watermark: old.watermark, ext: 'webp' });
    expect(data.profileId).not.toBe(old.id);
    expect(after.content_version).toBe(before.content_version + 1);
    expect(await first(statement(`SELECT 1 AS ok FROM audit_log WHERE entity_id = ? AND summary = 'Changed the processing profile'`, [w.id]), db())).toEqual({ ok: 1 });
    expect((await getStale(w.id)).photoIds.sort()).toEqual([...w.photos].sort());
  });

  it('the studio watermark when there is none → 400, nothing changed', async () => {
    const w = await world(1);
    const id = await profileIdOf(w.id);
    const res = await patch(w.id, { watermark: 'studio' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { errorCode: string }).errorCode).toBe('WATERMARK_NONE');
    expect(await profileIdOf(w.id)).toBe(id);
  });

  it.each([[{}], [{ display: { longEdge: 100, quality: 75 } }], [{ watermark: 'yes' }]])('refuses %j (400)', async (body) => {
    const w = await world(1);
    expect((await patch(w.id, body)).status).toBe(400);
  });

  it('an unknown gallery → 404', async () => {
    expect((await patch(crypto.randomUUID(), { watermark: 'none' })).status).toBe(404);
  });
});
