import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { NAMED_LISTS_MAX } from '@/lib/db/queries/favorite_lists';
import { getGallery } from '@/lib/db/queries/galleries';
import { deriveGalleryKeys, proofCookieName, signProofCookie, type GalleryKeys } from '@/lib/edge/gallery/access';
import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';
import { jsonRequest, params } from '@/lib/testing/routeHarness';

const lists = await import('./route');
const one = await import('./[listId]/route');

/** A visitor's named lists (plan p07 D7.17, T7.11): requireVisitor first, the caps in the write, own lists only. */
const SECRET = new Uint8Array(32).fill(7);
const SECRET_B64 = btoa(String.fromCharCode(...SECRET));

let testDb: TestDb;
let keys: GalleryKeys;
beforeAll(async () => {
  testDb = await createTestDb();
  keys = await deriveGalleryKeys(SECRET);
});
beforeEach(() => useTestPlatform({ db: testDb.db, env: { SETTINGS_ENCRYPTION_KEY: SECRET_B64, HASH_SALT: 'salt' } }));
afterEach(async () => {
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const opts = () => ({ db: testDb.db });

async function setup() {
  const g = await makeGallery(testDb.db, 'Maria & Jonas');
  const photos = await makeReadyPhotos(testDb.db, g.id, g.setId, 2);
  const maria = await makeVisitor(testDb.db, g.id, { name: 'Maria' });
  const ana = await makeVisitor(testDb.db, g.id, { name: 'Ana' });
  const slug = (await getGallery(g.id, opts()))!.slug;
  const cookieOf = async (visitorId: string) => `${proofCookieName(g.id)}=${await signProofCookie(keys.proof, { galleryId: g.id, visitorId })}`;
  return { ...g, slug, photos, maria: { id: maria.id, cookie: await cookieOf(maria.id) }, ana: { id: ana.id, cookie: await cookieOf(ana.id) } };
}

type Json = { data?: { id: string; name: string; shared?: boolean; photos?: string[] }; errorCode?: string; details?: { field?: string; message?: string } };
const json = async (res: Response) => (await res.json()) as Json;
const create = (slug: string, body: unknown, cookie?: string, headers: Record<string, string> = {}) => lists.POST(jsonRequest(`/api/g/${slug}/lists`, body, { cookie, headers }), params({ slug }));
const rename = (slug: string, listId: string, body: unknown, cookie?: string) =>
  one.PATCH(jsonRequest(`/api/g/${slug}/lists/${listId}`, body, { method: 'PATCH', cookie }), params({ slug, listId }));
const remove = (slug: string, listId: string, cookie?: string) => one.DELETE(jsonRequest(`/api/g/${slug}/lists/${listId}`, undefined, { method: 'DELETE', cookie }), params({ slug, listId }));
const named = () => all<{ id: string; visitor_id: string; name: string }>(statement(`SELECT id, visitor_id, name FROM favorite_lists WHERE kind = 'named' ORDER BY created_at, name`), opts());

describe('POST /api/g/[slug]/lists', () => {
  it('creates an empty named list for this visitor, the name cleaned', async () => {
    const s = await setup();
    const res = await create(s.slug, { name: '  Print‮   wall ' }, s.maria.cookie);
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const { data } = await json(res);
    expect(data).toEqual({ id: expect.any(String), name: 'Print wall', shared: false, photos: [] });
    expect(await named()).toEqual([{ id: data!.id, visitor_id: s.maria.id, name: 'Print wall' }]);
  });

  it('requireVisitor first: no cookie 401, another origin 403, a draft gallery 404; nothing written', async () => {
    const s = await setup();
    expect((await json(await create(s.slug, { name: 'Album' }))).errorCode).toBe('NOT_IDENTIFIED');
    expect((await create(s.slug, { name: 'Album' }, s.maria.cookie, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    await run(statement(`UPDATE galleries SET status = 'draft', published_at = NULL WHERE id = ?`, [s.id]), opts());
    expect((await create(s.slug, { name: 'Album' }, s.maria.cookie)).status).toBe(404);
    expect(await named()).toEqual([]);
  });

  it.each([
    [{}, 'Name the list.'],
    [{ name: '   ' }, 'Name the list.'],
    [{ name: 7 }, 'Name the list.'],
    [{ name: 'x'.repeat(41) }, 'Keep the name to 40 characters.'],
  ])('400 for %j', async (body, message) => {
    const s = await setup();
    const res = await create(s.slug, body, s.maria.cookie);
    expect(res.status).toBe(400);
    expect((await json(res)).details).toMatchObject({ field: 'name', message });
  });

  it('40 characters fit (code points, not bytes)', async () => {
    const s = await setup();
    expect((await create(s.slug, { name: 'é'.repeat(40) }, s.maria.cookie)).status).toBe(201);
  });

  it('a name the visitor already has is 409 (case-insensitive); another visitor may use it', async () => {
    const s = await setup();
    await create(s.slug, { name: 'Album' }, s.maria.cookie);
    const res = await create(s.slug, { name: 'ALBUM' }, s.maria.cookie);
    expect(res.status).toBe(409);
    expect((await json(res)).errorCode).toBe('LIST_NAME_TAKEN');
    expect((await create(s.slug, { name: 'Album' }, s.ana.cookie)).status).toBe(201);
  });

  it(`at most ${NAMED_LISTS_MAX} a visitor: the 11th is 409 LIST_LIMIT, in the write`, async () => {
    const s = await setup();
    for (let i = 1; i <= NAMED_LISTS_MAX; i++) expect((await create(s.slug, { name: `List ${i}` }, s.maria.cookie)).status).toBe(201);
    const res = await create(s.slug, { name: 'One more' }, s.maria.cookie);
    expect(res.status).toBe(409);
    expect((await json(res)).errorCode).toBe('LIST_LIMIT');
    expect((await named()).filter((l) => l.visitor_id === s.maria.id)).toHaveLength(NAMED_LISTS_MAX);
  });
});

describe('PATCH and DELETE /api/g/[slug]/lists/[listId]', () => {
  it('renames an own list; a name taken by another of theirs is 409; the same name again is fine', async () => {
    const s = await setup();
    const album = (await json(await create(s.slug, { name: 'Album' }, s.maria.cookie))).data!;
    await create(s.slug, { name: 'Grandma' }, s.maria.cookie);
    const res = await rename(s.slug, album.id, { name: 'Wedding album' }, s.maria.cookie);
    expect(res.status).toBe(200);
    expect((await json(res)).data).toEqual({ id: album.id, name: 'Wedding album' });
    expect((await json(await rename(s.slug, album.id, { name: 'grandma' }, s.maria.cookie))).errorCode).toBe('LIST_NAME_TAKEN');
    expect((await rename(s.slug, album.id, { name: 'Wedding Album' }, s.maria.cookie)).status).toBe(200);
  });

  it('another visitor’s list, a system list or a bad id is 404, unchanged', async () => {
    const s = await setup();
    const album = (await json(await create(s.slug, { name: 'Album' }, s.maria.cookie))).data!;
    expect((await rename(s.slug, album.id, { name: 'Mine now' }, s.ana.cookie)).status).toBe(404);
    expect((await remove(s.slug, album.id, s.ana.cookie)).status).toBe(404);
    const favourites = (await all<{ id: string }>(statement(`SELECT id FROM favorite_lists WHERE visitor_id = ? AND kind = 'favourites'`, [s.maria.id]), opts()))[0]!.id;
    expect((await rename(s.slug, favourites, { name: 'Hearts' }, s.maria.cookie)).status).toBe(404);
    expect((await remove(s.slug, favourites, s.maria.cookie)).status).toBe(404);
    expect((await rename(s.slug, 'nope', { name: 'x' }, s.maria.cookie)).status).toBe(404);
    expect(await named()).toEqual([{ id: album.id, visitor_id: s.maria.id, name: 'Album' }]);
  });

  it('deletes an own list with its photos; a second delete is 404', async () => {
    const s = await setup();
    const album = (await json(await create(s.slug, { name: 'Album' }, s.maria.cookie))).data!;
    await run(statement('INSERT INTO favorites (list_id, photo_id, gallery_id) VALUES (?, ?, ?), (?, ?, ?)', [album.id, s.photos[0]!, s.id, album.id, s.photos[1]!, s.id]), opts());
    const res = await remove(s.slug, album.id, s.maria.cookie);
    expect(res.status).toBe(200);
    expect((await json(res)).data).toEqual({ id: album.id });
    expect(await named()).toEqual([]);
    expect(await all(statement('SELECT 1 FROM favorites WHERE list_id = ?', [album.id]), opts())).toEqual([]);
    expect((await remove(s.slug, album.id, s.maria.cookie)).status).toBe(404);
  });

  it('requireVisitor first on both', async () => {
    const s = await setup();
    const album = (await json(await create(s.slug, { name: 'Album' }, s.maria.cookie))).data!;
    expect((await json(await rename(s.slug, album.id, { name: 'x' }))).errorCode).toBe('NOT_IDENTIFIED');
    expect((await json(await remove(s.slug, album.id))).errorCode).toBe('NOT_IDENTIFIED');
  });
});
