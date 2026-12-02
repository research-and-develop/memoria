import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { first, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { getGallery } from '@/lib/db/queries/galleries';
import { deriveGalleryKeys, proofCookieName, signProofCookie, type GalleryKeys } from '@/lib/edge/gallery/access';
import { newShareToken } from '@/lib/proofing/lists';
import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';
import { jsonRequest, params } from '@/lib/testing/routeHarness';

import { DELETE, POST } from './route';

/** *Share list* / *Stop sharing* (plan p07 D7.17): requireVisitor first; own named lists only; a 22-character token, revocable at once. */
const SECRET = new Uint8Array(32).fill(7);

let testDb: TestDb;
let keys: GalleryKeys;
beforeAll(async () => {
  testDb = await createTestDb();
  keys = await deriveGalleryKeys(SECRET);
});
beforeEach(() => useTestPlatform({ db: testDb.db, env: { SETTINGS_ENCRYPTION_KEY: btoa(String.fromCharCode(...SECRET)), HASH_SALT: 'salt' } }));
afterEach(async () => {
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const opts = () => ({ db: testDb.db });

async function setup() {
  const g = await makeGallery(testDb.db, 'Maria & Jonas');
  await makeReadyPhotos(testDb.db, g.id, g.setId, 1);
  const maria = await makeVisitor(testDb.db, g.id, { name: 'Maria' });
  const ana = await makeVisitor(testDb.db, g.id, { name: 'Ana' });
  const slug = (await getGallery(g.id, opts()))!.slug;
  const listId = crypto.randomUUID();
  const now = new Date().toISOString();
  await testDb.db.run(
    statement("INSERT INTO favorite_lists (id, gallery_id, visitor_id, kind, name, created_at, updated_at) VALUES (?, ?, ?, 'named', 'Print wall', ?, ?)", [listId, g.id, maria.id, now, now]),
  );
  const cookieOf = async (visitorId: string) => `${proofCookieName(g.id)}=${await signProofCookie(keys.proof, { galleryId: g.id, visitorId })}`;
  return { galleryId: g.id, slug, listId, maria: await cookieOf(maria.id), ana: await cookieOf(ana.id) };
}

const share = (s: { slug: string; listId: string }, cookie?: string) => POST(jsonRequest(`/api/g/${s.slug}/lists/${s.listId}/share`, {}, { cookie }), params({ slug: s.slug, listId: s.listId }));
const stop = (s: { slug: string; listId: string }, cookie?: string) =>
  DELETE(jsonRequest(`/api/g/${s.slug}/lists/${s.listId}/share`, undefined, { method: 'DELETE', cookie }), params({ slug: s.slug, listId: s.listId }));
const tokenOf = async (listId: string) => (await first<{ share_token: string | null }>(statement('SELECT share_token FROM favorite_lists WHERE id = ?', [listId]), opts()))?.share_token ?? null;

describe('newShareToken', () => {
  it('is 128 bits as base64url: 22 characters, a new one each time', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => newShareToken()));
    expect(tokens.size).toBe(50);
    for (const t of tokens) expect(t).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});

describe('POST/DELETE /api/g/[slug]/lists/[listId]/share', () => {
  it('Share list: the token stored, the link answered; sharing again gives the same link', async () => {
    const s = await setup();
    const res = await share(s, s.maria);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const { data } = (await res.json()) as { data: { id: string; shared: boolean; url: string } };
    const token = await tokenOf(s.listId);
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(data).toEqual({ id: s.listId, shared: true, url: expect.stringMatching(new RegExp(`/g/${s.slug}\\?list=${token}$`)) });
    const again = (await (await share(s, s.maria)).json()) as { data: { url: string } };
    expect(again.data.url).toBe(data.url);
  });

  it('Stop sharing: the token cleared (every link 404s); sharing after gives a NEW link', async () => {
    const s = await setup();
    await share(s, s.maria);
    const first = await tokenOf(s.listId);
    const res = await stop(s, s.maria);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { id: s.listId, shared: false } });
    expect(await tokenOf(s.listId)).toBeNull();
    await share(s, s.maria);
    expect(await tokenOf(s.listId)).not.toBe(first);
  });

  it("another visitor's list, a system list, or no mp_: nothing changes", async () => {
    const s = await setup();
    expect((await share(s, s.ana)).status).toBe(404);
    expect((await stop(s, s.ana)).status).toBe(404);
    expect(await tokenOf(s.listId)).toBeNull();
    const favourites = (await first<{ id: string }>(statement("SELECT id FROM favorite_lists WHERE kind = 'favourites' LIMIT 1"), opts()))!.id;
    expect((await share({ slug: s.slug, listId: favourites }, s.maria)).status).toBe(404);
    const none = await share(s);
    expect(none.status).toBe(401);
    expect(await none.json()).toMatchObject({ errorCode: 'NOT_IDENTIFIED' });
  });
});
