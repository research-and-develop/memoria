import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { getGallery } from '@/lib/db/queries/galleries';
import { deriveGalleryKeys, proofCookieName, signProofCookie, verifyContinueToken } from '@/lib/edge/gallery/access';
import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';
import { atFixedTime, jsonRequest, params } from '@/lib/testing/routeHarness';

import { POST } from './route';

/** *Continue on another device* (plan p07 D7.16): `requireVisitor` first; a 7-day link for THIS visitor; nothing written. */
const SECRET = new Uint8Array(32).fill(9);
const ENV = { SETTINGS_ENCRYPTION_KEY: btoa(String.fromCharCode(...SECRET)), HASH_SALT: 'salt' };

let testDb: TestDb;
beforeAll(async () => {
  testDb = await createTestDb();
});
beforeEach(() => useTestPlatform({ db: testDb.db, env: ENV }));
afterEach(async () => {
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const opts = () => ({ db: testDb.db });

async function visitor() {
  const { id, setId } = await makeGallery(testDb.db, 'Maria & Jonas');
  await makeReadyPhotos(testDb.db, id, setId, 1);
  const v = await makeVisitor(testDb.db, id);
  const keys = await deriveGalleryKeys(SECRET);
  const cookie = `${proofCookieName(id)}=${await signProofCookie(keys.proof, { galleryId: id, visitorId: v.id })}`;
  return { galleryId: id, visitorId: v.id, slug: (await getGallery(id, opts()))!.slug, cookie, keys };
}

const link = (w: { slug: string }, cookie?: string) => POST(jsonRequest(`/api/g/${w.slug}/continue`, {}, { cookie }), params({ slug: w.slug }));

describe('POST /api/g/[slug]/continue', () => {
  it('answers a 7-day link to the gallery carrying a token for THIS visitor; writes nothing but the rate hit', async () => {
    const w = await visitor();
    const res = await link(w, w.cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { data } = (await res.json()) as { data: { url: string; expiresAt: string } };
    const url = new URL(data.url);
    expect(url.pathname).toBe(`/g/${w.slug}`);
    expect(await verifyContinueToken(w.keys.proof, url.searchParams.get('continue'), { galleryId: w.galleryId, now: new Date() })).toBe(w.visitorId);
    const days = (Date.parse(data.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
    expect((await all(statement('SELECT bucket FROM rate_limits'), opts())).map((r) => (r as { bucket: string }).bucket)).toEqual([`proofing:continue:${w.visitorId}`]);
  });

  it('no mp_ cookie → 401 NOT_IDENTIFIED; cross-origin → 403', async () => {
    const w = await visitor();
    const none = await link(w);
    expect(none.status).toBe(401);
    expect(await none.json()).toMatchObject({ errorCode: 'NOT_IDENTIFIED' });
    const cross = await POST(jsonRequest(`/api/g/${w.slug}/continue`, {}, { cookie: w.cookie, headers: { 'sec-fetch-site': 'cross-site' } }), params({ slug: w.slug }));
    expect(cross.status).toBe(403);
  });

  it('10 links an hour per visitor → 429', async () => {
    const w = await visitor();
    await atFixedTime(async () => {
      for (let i = 0; i < 10; i++) expect((await link(w, w.cookie)).status).toBe(200);
      expect((await link(w, w.cookie)).status).toBe(429);
    });
  });
});
