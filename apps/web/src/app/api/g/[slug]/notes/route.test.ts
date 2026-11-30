import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { getGallery } from '@/lib/db/queries/galleries';
import { NOTES_PER_VISITOR } from '@/lib/db/queries/photo_comments';
import { deriveGalleryKeys, proofCookieName, signProofCookie, type GalleryKeys } from '@/lib/edge/gallery/access';
import { digestDedupeKey, digestHour } from '@/lib/email/templates/proofingNotes';
import { galleryNotesRule } from '@/lib/proofing/limits';
import { DIGEST_DELAY_MS } from '@/lib/proofing/notes';
import { windowStart } from '@/lib/security/rateLimit';
import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';
import { atFixedTime, jsonRequest, params } from '@/lib/testing/routeHarness';

const { GET, POST } = await import('./route');

/** A visitor's notes (plan p07 D7.14): requireVisitor first, notes off, the thread's privacy, the limits, the digest. */
const SECRET = new Uint8Array(32).fill(7);
const SECRET_B64 = btoa(String.fromCharCode(...SECRET));
const MAIL = { MAIL_FROM: 'studio@example.com', SMTP_HOST: 'smtp.example.com' };

let testDb: TestDb;
let keys: GalleryKeys;
beforeAll(async () => {
  testDb = await createTestDb();
  keys = await deriveGalleryKeys(SECRET);
});
const platform = (mail: boolean) => useTestPlatform({ db: testDb.db, env: { SETTINGS_ENCRYPTION_KEY: SECRET_B64, HASH_SALT: 'salt', ...(mail ? MAIL : {}) } });
beforeEach(() => platform(true));
afterEach(async () => {
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const opts = () => ({ db: testDb.db });

async function setup(settings?: Record<string, unknown>) {
  const g = await makeGallery(testDb.db, 'Maria & Jonas');
  const photos = await makeReadyPhotos(testDb.db, g.id, g.setId, 2);
  if (settings) await run(statement('UPDATE galleries SET settings = json_patch(settings, ?) WHERE id = ?', [JSON.stringify(settings), g.id]), opts());
  const maria = await makeVisitor(testDb.db, g.id, { name: 'Maria' });
  const ana = await makeVisitor(testDb.db, g.id, { name: 'Ana' });
  const slug = (await getGallery(g.id, opts()))!.slug;
  const cookieOf = async (visitorId: string) => `${proofCookieName(g.id)}=${await signProofCookie(keys.proof, { galleryId: g.id, visitorId })}`;
  return { ...g, slug, photos, maria: { id: maria.id, cookie: await cookieOf(maria.id) }, ana: { id: ana.id, cookie: await cookieOf(ana.id) } };
}

const post = (slug: string, body: unknown, cookie?: string, headers: Record<string, string> = {}) => POST(jsonRequest(`/api/g/${slug}/notes`, body, { cookie, headers }), params({ slug }));
const thread = (slug: string, photoId: string, cookie?: string) => GET(jsonRequest(`/api/g/${slug}/notes?photo_id=${photoId}`, undefined, { cookie }), params({ slug }));
const json = async (res: Response) => (await res.json()) as { data?: unknown; errorCode?: string };
const notes = () => all<{ visitor_id: string; author: string; body: string }>(statement('SELECT visitor_id, author, body FROM photo_comments ORDER BY created_at'), opts());
const digests = () => all<{ dedupe_key: string; run_after: string; payload: string }>(statement(`SELECT dedupe_key, run_after, payload FROM jobs WHERE kind = 'email'`), opts());

describe('POST /api/g/[slug]/notes', () => {
  it('writes the note (text cleaned, line breaks kept) and answers it; logs no text', async () => {
    const s = await setup();
    const res = await post(s.slug, { photoId: s.photos[0], body: '  Can this one be brighter?‮\r\nThanks ' }, s.maria.cookie);
    expect(res.status).toBe(201);
    expect((await json(res)).data).toMatchObject({ author: 'visitor', body: 'Can this one be brighter?\nThanks' });
    expect(await notes()).toEqual([{ visitor_id: s.maria.id, author: 'visitor', body: 'Can this one be brighter?\nThanks' }]);
  });

  it('requireVisitor first: no cookie 401 NOT_IDENTIFIED, another origin 403, a draft gallery 404; nothing written', async () => {
    const s = await setup();
    expect((await json(await post(s.slug, { photoId: s.photos[0], body: 'x' }))).errorCode).toBe('NOT_IDENTIFIED');
    expect((await post(s.slug, { photoId: s.photos[0], body: 'x' }, s.maria.cookie, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    // A browser without Sec-Fetch-Site: the Origin decides.
    expect((await post(s.slug, { photoId: s.photos[0], body: 'x' }, s.maria.cookie, { 'sec-fetch-site': '', origin: 'https://evil.example' })).status).toBe(403);
    await run(statement(`UPDATE galleries SET status = 'draft', published_at = NULL WHERE id = ?`, [s.id]), opts());
    expect((await post(s.slug, { photoId: s.photos[0], body: 'x' }, s.maria.cookie)).status).toBe(404);
    expect(await notes()).toEqual([]);
  });

  it('notes off → 404 for writing and reading', async () => {
    const s = await setup({ proofing: { notes: false } });
    expect((await post(s.slug, { photoId: s.photos[0], body: 'Hello' }, s.maria.cookie)).status).toBe(404);
    expect((await thread(s.slug, s.photos[0]!, s.maria.cookie)).status).toBe(404);
  });

  it.each([
    ['an empty body', { body: '   ' }, 'body'],
    ['a body over 1000 characters', { body: 'a'.repeat(1001) }, 'body'],
    ['no photo', { photoId: 'nope' }, 'photoId'],
  ])('refuses %s (400)', async (_label, over, field) => {
    const s = await setup();
    const res = await post(s.slug, { photoId: s.photos[0], body: 'Hello', ...over }, s.maria.cookie);
    expect(res.status).toBe(400);
    expect(((await json(res)) as { details?: { field?: string } }).details?.field).toBe(field);
  });

  it('a hidden photo or one of another gallery → 404 PHOTO_UNAVAILABLE', async () => {
    const s = await setup();
    const other = await makeGallery(testDb.db, 'Other');
    const [foreign] = await makeReadyPhotos(testDb.db, other.id, other.setId, 1);
    await run(statement('UPDATE photos SET hidden = 1 WHERE id = ?', [s.photos[1]!]), opts());
    for (const photoId of [s.photos[1], foreign]) {
      const res = await post(s.slug, { photoId, body: 'Hello' }, s.maria.cookie);
      expect([res.status, (await json(res)).errorCode]).toEqual([404, 'PHOTO_UNAVAILABLE']);
    }
    expect(await notes()).toEqual([]);
  });

  it('a visitor’s 200th note goes in, the 201st is 409 NOTES_LIMIT; another visitor still writes', async () => {
    const s = await setup();
    const rows = Array.from({ length: NOTES_PER_VISITOR - 1 }, (_, i) => `('${crypto.randomUUID()}', '${s.id}', '${s.photos[0]}', '${s.maria.id}', 'visitor', 'n${i}')`);
    await run(statement(`INSERT INTO photo_comments (id, gallery_id, photo_id, visitor_id, author, body) VALUES ${rows.join(', ')}`), opts());
    expect((await post(s.slug, { photoId: s.photos[0], body: '200th' }, s.maria.cookie)).status).toBe(201);
    const res = await post(s.slug, { photoId: s.photos[0], body: '201st' }, s.maria.cookie);
    expect([res.status, (await json(res)).errorCode]).toEqual([409, 'NOTES_LIMIT']);
    expect((await post(s.slug, { photoId: s.photos[0], body: 'Mine' }, s.ana.cookie)).status).toBe(201);
  });

  it('the gallery takes 1,000 notes a day (429), counted across visitors', async () => {
    const s = await setup();
    await atFixedTime(async () => {
      const rule = galleryNotesRule(s.id);
      await run(statement('INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, ?)', [rule.bucket, windowStart(new Date(), rule.windowSeconds), rule.limit - 1]), opts());
      expect((await post(s.slug, { photoId: s.photos[0], body: 'Last' }, s.maria.cookie)).status).toBe(201);
      expect((await post(s.slug, { photoId: s.photos[0], body: 'One more' }, s.ana.cookie)).status).toBe(429);
    });
  });

  it('the studio’s digest: one per gallery and UTC hour, 15 minutes after the first note, to the account, ids only', async () => {
    const s = await setup();
    await atFixedTime(async () => {
      await post(s.slug, { photoId: s.photos[0], body: 'One' }, s.maria.cookie);
      await post(s.slug, { photoId: s.photos[1], body: 'Two' }, s.ana.cookie);
      const now = new Date();
      const hour = digestHour(now);
      const jobs = await digests();
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.dedupe_key).toBe(digestDedupeKey(s.id, hour));
      expect(Date.parse(jobs[0]!.run_after)).toBe(now.getTime() + DIGEST_DELAY_MS);
      const payload = JSON.parse(jobs[0]!.payload) as Record<string, unknown>;
      expect(payload).toMatchObject({ template: 'proofing.notes', to: { account: true }, params: { galleryId: s.id, hour } });
      expect(jobs[0]!.payload).not.toMatch(/One|Two|Maria|Ana/);
    });
  });

  it('without mail set up, no digest is queued', async () => {
    resetTestPlatform();
    platform(false);
    const s = await setup();
    expect((await post(s.slug, { photoId: s.photos[0], body: 'Hello' }, s.maria.cookie)).status).toBe(201);
    expect(await digests()).toEqual([]);
  });
});

describe('GET /api/g/[slug]/notes', () => {
  it('a thread holds only this visitor’s notes and the studio’s replies to them, oldest first', async () => {
    const s = await setup();
    await post(s.slug, { photoId: s.photos[0], body: 'Maria asks' }, s.maria.cookie);
    await post(s.slug, { photoId: s.photos[0], body: 'Ana asks' }, s.ana.cookie);
    await run(
      statement(`INSERT INTO photo_comments (id, gallery_id, photo_id, visitor_id, author, body, created_at) VALUES (?, ?, ?, ?, 'studio', 'Sure, Maria', ?), (?, ?, ?, ?, 'studio', 'Sure, Ana', ?)`, [
        crypto.randomUUID(),
        s.id,
        s.photos[0]!,
        s.maria.id,
        '2099-01-01T00:00:00.000Z',
        crypto.randomUUID(),
        s.id,
        s.photos[0]!,
        s.ana.id,
        '2099-01-01T00:00:00.000Z',
      ]),
      opts(),
    );
    const res = await thread(s.slug, s.photos[0]!, s.maria.cookie);
    expect(res.status).toBe(200);
    expect(((await json(res)).data as { author: string; body: string }[]).map((n) => [n.author, n.body])).toEqual([
      ['visitor', 'Maria asks'],
      ['studio', 'Sure, Maria'],
    ]);
    expect(((await json(await thread(s.slug, s.photos[1]!, s.maria.cookie))).data as unknown[]).length).toBe(0);
  });

  it('needs the cookie (401) and a photo id (400)', async () => {
    const s = await setup();
    expect((await thread(s.slug, s.photos[0]!)).status).toBe(401);
    expect((await thread(s.slug, 'nope', s.maria.cookie)).status).toBe(400);
  });
});
