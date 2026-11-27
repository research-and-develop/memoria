import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { batch } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { insertGalleryStatement } from '@/lib/db/queries/galleries';
import { galleryInsert, uuid } from '@/lib/db/queries/galleries/testFixtures';
import { proofCookieName } from '@/lib/edge/gallery/access';
import { jsonRequest, params } from '@/lib/testing/routeHarness';

const { POST } = await import('./route');

/** *Not you?* (plan p07 D7.4): clears this gallery's `mp_` cookie, nothing else. */
let testDb: TestDb;
beforeAll(async () => {
  testDb = await createTestDb();
});
beforeEach(() => {
  useTestPlatform({ db: testDb.db, env: {} });
});
afterEach(async () => {
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const forget = (slug: string, headers: Record<string, string> = {}) =>
  POST(jsonRequest(`/api/g/${slug}/visitor/forget`, {}, { headers, cookie: 'mp_0123=junk' }), params({ slug }));

describe('POST /api/g/[slug]/visitor/forget', () => {
  it("clears the gallery's mp_ cookie, valid or not (Max-Age=0, Path=/, HttpOnly, SameSite=Lax)", async () => {
    const g = galleryInsert({ id: uuid('9a11e7') });
    await batch([insertGalleryStatement(g)], { db: testDb.db });
    const res = await forget(g.slug);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { ok: true } });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.getSetCookie()).toEqual([`${proofCookieName(g.id)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`]);
  });

  it('cross-origin → 403, no cookie', async () => {
    const g = galleryInsert({ id: uuid('9a11e7') });
    await batch([insertGalleryStatement(g)], { db: testDb.db });
    const res = await forget(g.slug, { 'sec-fetch-site': 'cross-site' });
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it.each(['no-such-gallery', 'Bad_Slug'])('an unknown or malformed slug %j → 404', async (slug) => {
    expect((await forget(slug)).status).toBe(404);
  });
});
