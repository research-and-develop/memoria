import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { getPlatform } from '@repo/platform/current';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { PLACEHOLDER } from '@/lib/db/queries/galleries/testFixtures';
import { listSets } from '@/lib/db/queries/photo_sets';
import { getPhotos, MAX_BULK_PHOTOS } from '@/lib/db/queries/photos';
import { createGallery } from '@/lib/galleries/galleries';
import { photoKeys } from '@/lib/galleries/keys';
import { parseGalleryInput } from '@/lib/galleries/parseGalleryInput';
import { CHECK_BATCH, CHECK_RATE_RULE } from '@/lib/galleries/parseUploadInput';
import { windowStart } from '@/lib/security/rateLimit';
import { BRANDING_DEFAULTS } from '@/lib/settings/parseBrandingInput';
import { GALLERY_DEFAULTS } from '@/lib/settings/parseGalleryDefaultsInput';
import { adminCookie, atFixedTime, jsonRequest, params } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const check = await import('./route');
const register = await import('../route');
const complete = await import('../complete/route');

let testDb: TestDb;
let passwordHash: string;
let cookie: string;
const db = () => ({ db: testDb.db });

beforeAll(async () => {
  testDb = await createTestDb();
  passwordHash = await hashPassword('a-long-test-password-123', 1_000);
});
beforeEach(async () => {
  useTestPlatform({
    db: testDb.db,
    env: { ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: passwordHash, HASH_SALT: 'salt', TOTP_ENCRYPTION_KEY: TEST_TOTP_KEY_B64, NEXTJS_ENV: 'development', MEDIA_DEV_SIGNING_SECRET: 'test-media-dev-signing-secret-0123456789' },
  });
  cookie = await adminCookie(passwordHash, testDb.db);
});
afterEach(async () => {
  await flushDeferred();
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

async function newGallery() {
  const parsed = parseGalleryInput({ title: 'Shoot', watermark: false }, { defaults: GALLERY_DEFAULTS, branding: BRANDING_DEFAULTS });
  if (!parsed.ok) throw new Error(parsed.message);
  const { id } = await createGallery(parsed.value, db());
  const [set] = await listSets(id, db());
  return { id, setId: set!.id };
}

let n = 0;
const hash = () => (++n).toString(16).padStart(64, '0');
const photo = (sha256: string) => ({
  filename: `IMG_${n}.jpg`,
  contentType: 'image/jpeg',
  sha256,
  bytes: { original: 1000, thumb: 100, display: 400 },
  width: 6000,
  height: 4000,
  displayWidth: 1600,
  displayHeight: 1067,
  derivativeExt: 'webp',
  takenAt: null,
  color: PLACEHOLDER,
  meta: {},
});

const request = (galleryId: string, body: unknown, withCookie = true) =>
  check.POST(jsonRequest(`/api/admin/galleries/${galleryId}/uploads/check`, body, withCookie ? { cookie } : {}), params({ id: galleryId }));
const checked = async (galleryId: string, sha256: string[]) => ((await (await request(galleryId, { sha256 })).json()) as { data: { ready: string[]; uploading: string[] } }).data;

/** Register these hashes; the first one is stored and completed (ready), the rest stay uploading. */
async function upload(galleryId: string, setId: string, hashes: string[]): Promise<string[]> {
  const res = await register.POST(jsonRequest(`/api/admin/galleries/${galleryId}/uploads`, { setId, photos: hashes.map(photo) }, { cookie }), params({ id: galleryId }));
  const ids = ((await res.json()) as { data: { photoId: string }[] }).data.map((r) => r.photoId);
  const [row] = await getPhotos({ galleryId, ids: [ids[0]!] }, db());
  const keys = photoKeys(row!);
  await getPlatform().blobs('originals').put(keys.original, new Uint8Array(1000), { contentType: 'image/jpeg' });
  await getPlatform().blobs('media').put(keys.thumb, new Uint8Array(100), { contentType: 'image/webp' });
  await getPlatform().blobs('media').put(keys.display, new Uint8Array(400), { contentType: 'image/webp' });
  await complete.POST(jsonRequest(`/api/admin/galleries/${galleryId}/uploads/complete`, { photoIds: [ids[0]] }, { cookie }), params({ id: galleryId }));
  return ids;
}

describe('POST …/uploads/check', () => {
  it('sorts hashes into ready and uploading; a deleted photo and an unknown file are in neither', async () => {
    const { id, setId } = await newGallery();
    const [ready, uploading, deleted, unknown] = [hash(), hash(), hash(), hash()];
    const ids = await upload(id, setId, [ready, uploading, deleted]);
    await run(statement(`UPDATE photos SET status = 'deleted', sha256 = NULL WHERE id = ?`, [ids[2]!]), db()); // as the delete does (D5.9)
    expect(await checked(id, [unknown, deleted, uploading, ready])).toEqual({ ready: [ready], uploading: [uploading] });
  });

  it('answers per gallery: the same file in another gallery is unknown here', async () => {
    const a = await newGallery();
    const b = await newGallery();
    const [ready] = [hash()];
    await upload(a.id, a.setId, [ready]);
    expect(await checked(b.id, [ready])).toEqual({ ready: [], uploading: [] });
  });

  it('90 hashes in one request (D1: 100 bound parameters with the gallery id)', async () => {
    expect(CHECK_BATCH).toBe(MAX_BULK_PHOTOS);
    const { id } = await newGallery();
    const hashes = Array.from({ length: CHECK_BATCH }, hash);
    expect((await request(id, { sha256: hashes })).status).toBe(200);
  });

  it.each([
    ['no hashes', { sha256: [] }],
    ['91 hashes', { sha256: Array.from({ length: 91 }, () => '0'.repeat(64)) }],
    ['upper-case hex', { sha256: ['A'.repeat(64)] }],
    ['a short hash', { sha256: ['ab'] }],
    ['not a list', { sha256: 'ab' }],
  ])('refuses %s (400)', async (_label, body) => {
    const { id } = await newGallery();
    expect((await request(id, body)).status).toBe(400);
  });

  it('401 without a session; 404 for a non-UUID, an unknown or a deleted gallery', async () => {
    const { id } = await newGallery();
    expect((await request(id, { sha256: [hash()] }, false)).status).toBe(401);
    expect((await request('not-a-uuid', { sha256: [hash()] })).status).toBe(404);
    expect((await request(crypto.randomUUID(), { sha256: [hash()] })).status).toBe(404);
    await run(statement('UPDATE galleries SET deleted_at = ? WHERE id = ?', [new Date().toISOString(), id]), db());
    expect((await request(id, { sha256: [hash()] })).status).toBe(404);
  });

  it('the limit is 120 checks an hour', () => {
    expect(CHECK_RATE_RULE).toEqual({ bucket: 'upload_check', limit: 120, windowSeconds: 3600 });
  });

  it('the 120th check in an hour passes, the 121st is 429', async () => {
    const { id } = await newGallery();
    const h = hash();
    await atFixedTime(async () => {
      // 119 checks already counted in this window: one statement instead of 119 requests.
      const window = windowStart(new Date(), CHECK_RATE_RULE.windowSeconds);
      await run(statement('INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, ?)', [CHECK_RATE_RULE.bucket, window, CHECK_RATE_RULE.limit - 1]), db());
      expect((await request(id, { sha256: [h] })).status).toBe(200);
      const res = await request(id, { sha256: [h] });
      expect(res.status).toBe(429);
      expect(res.headers.get('Retry-After')).toMatch(/^\d+$/);
    });
  });
});
