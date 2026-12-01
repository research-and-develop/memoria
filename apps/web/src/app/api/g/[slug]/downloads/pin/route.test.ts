import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { all, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { logger } from '@repo/logger';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { getGallery } from '@/lib/db/queries/galleries';
import { setDownloadPin } from '@/lib/downloads/downloadPin';
import { deriveGalleryKeys, downloadCookieName, proofCookieName, signProofCookie, verifyDownloadCookie } from '@/lib/edge/gallery/access';
import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';
import { atFixedTime, jsonRequest, params } from '@/lib/testing/routeHarness';

import { POST } from './route';

/**
 * The download PIN (plan p09 D9.6): the order; a wrong PIN; only wrong PINs count, 5 an hour per IP and
 * 20 a day per gallery, and a locked state refuses even the right PIN; the `mk_` cookie for this gallery,
 * visitor and PIN version; a changed PIN ends it; the PIN never in a log.
 */
const SECRET = new Uint8Array(32).fill(9);
const ENV = { SETTINGS_ENCRYPTION_KEY: btoa(String.fromCharCode(...SECRET)), HASH_SALT: 'salt' };
const PIN = '4721';

let testDb: TestDb;
beforeAll(async () => {
  testDb = await createTestDb();
});
beforeEach(() => useTestPlatform({ db: testDb.db, env: ENV }));
afterEach(async () => {
  vi.restoreAllMocks();
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const opts = () => ({ db: testDb.db });

async function visitor(over: { pin?: boolean; sharing?: boolean } = {}) {
  const { id, setId } = await makeGallery(testDb.db, 'Maria & Jonas');
  await makeReadyPhotos(testDb.db, id, setId, 1);
  if (over.sharing !== false) await run(statement("UPDATE galleries SET purpose = 'sharing' WHERE id = ?", [id]), opts());
  const v = await makeVisitor(testDb.db, id);
  if (over.pin !== false) await setDownloadPin(id, PIN, opts());
  const keys = await deriveGalleryKeys(SECRET);
  const cookie = `${proofCookieName(id)}=${await signProofCookie(keys.proof, { galleryId: id, visitorId: v.id })}`;
  return { galleryId: id, visitorId: v.id, slug: (await getGallery(id, opts()))!.slug, cookie, keys };
}

type W = Awaited<ReturnType<typeof visitor>>;
const enter = (w: Pick<W, 'slug' | 'cookie'>, pin: unknown, ip = '203.0.113.7', cookie = w.cookie) =>
  POST(jsonRequest(`/api/g/${w.slug}/downloads/pin`, { pin }, { cookie, headers: { 'cf-connecting-ip': ip } }), params({ slug: w.slug }));
const mkOf = (res: Response) => /mk_[0-9a-f]{12}=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? null;
const pinRows = async () => all<{ bucket: string; count: number }>(statement("SELECT bucket, count FROM rate_limits WHERE bucket LIKE 'downloads:pin-%' ORDER BY bucket"), opts());

describe('POST /api/g/[slug]/downloads/pin', () => {
  it('the right PIN sets mk_ for 30 days, for this gallery, visitor and PIN version; nothing counted', async () => {
    const w = await visitor();
    const res = await enter(w, ` ${PIN} `);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { ok: true } });
    expect(res.headers.get('set-cookie')).toMatch(new RegExp(`^${downloadCookieName(w.galleryId)}=.+; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax`));
    const mk = mkOf(res);
    const g = (await getGallery(w.galleryId, opts()))!;
    expect(await verifyDownloadCookie(w.keys.download, mk, { galleryId: w.galleryId, visitorId: w.visitorId, pinVersion: g.download_pin_version, now: new Date() })).toBe(true);
    expect(await pinRows()).toEqual([]);
  });

  it('a changed PIN ends the old cookie', async () => {
    const w = await visitor();
    const mk = mkOf(await enter(w, PIN));
    const before = (await getGallery(w.galleryId, opts()))!.download_pin_version;
    await setDownloadPin(w.galleryId, '0000', opts());
    expect(await verifyDownloadCookie(w.keys.download, mk, { galleryId: w.galleryId, visitorId: w.visitorId, pinVersion: before + 1, now: new Date() })).toBe(false);
  });

  it('a wrong PIN → 400 PIN_WRONG, counted per IP and per gallery; a malformed one → 400, not counted', async () => {
    const w = await visitor();
    const wrong = await enter(w, '1234');
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({ errorCode: 'PIN_WRONG' });
    expect(mkOf(wrong)).toBeNull();
    expect((await pinRows()).map((r) => [r.bucket.split(':')[1], r.count])).toEqual([
      ['pin-gallery', 1],
      ['pin-ip', 1],
    ]);
    for (const bad of ['12', '12345', 'abcd', 4721, null]) {
      const res = await enter(w, bad);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ errorCode: 'INVALID_PARAMS' });
    }
    expect((await pinRows()).every((r) => r.count === 1)).toBe(true);
  });

  it('5 wrong an hour per IP locks that IP, even for the right PIN (429 PIN_LOCKED); another IP still works', async () => {
    const w = await visitor();
    await atFixedTime(async () => {
      for (let i = 0; i < 5; i++) expect((await enter(w, '1111')).status).toBe(400);
      const locked = await enter(w, PIN);
      expect(locked.status).toBe(429);
      expect(await locked.json()).toMatchObject({ errorCode: 'PIN_LOCKED', details: { retryAfterSeconds: expect.any(Number) } });
      expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(mkOf(locked)).toBeNull();
      expect((await enter(w, PIN, '198.51.100.9')).status).toBe(200);
    });
  });

  it('20 wrong a day per gallery locks every IP', async () => {
    const w = await visitor();
    await atFixedTime(async () => {
      for (let i = 0; i < 20; i++) expect((await enter(w, '1111', `198.51.100.${i + 1}`)).status).toBe(400);
      const locked = await enter(w, PIN, '192.0.2.200');
      expect(locked.status).toBe(429);
      expect(await locked.json()).toMatchObject({ errorCode: 'PIN_LOCKED' });
    });
  });

  it('a gallery without a PIN → 409 PIN_NOT_SET; downloads closed → 404; no mp_ → 401 NOT_IDENTIFIED', async () => {
    const noPin = await visitor({ pin: false });
    const res = await enter(noPin, PIN);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ errorCode: 'PIN_NOT_SET' });

    const closed = await visitor({ sharing: false });
    expect((await enter(closed, PIN)).status).toBe(404);

    const w = await visitor();
    const none = await enter(w, PIN, '203.0.113.7', 'mv=x');
    expect(none.status).toBe(401);
    expect(await none.json()).toMatchObject({ errorCode: 'NOT_IDENTIFIED' });
  });

  it('never logs the PIN', async () => {
    const lines: string[] = [];
    for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(logger, level).mockImplementation((entry: unknown) => void lines.push(JSON.stringify(entry)));
    const w = await visitor();
    await enter(w, '9876');
    await enter(w, PIN);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toMatch(/9876|4721/);
  });
});
