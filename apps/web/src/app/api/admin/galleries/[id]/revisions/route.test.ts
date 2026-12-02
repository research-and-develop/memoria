import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, first, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { verifyBlobToken } from '@repo/platform/blobToken';
import { getPlatform } from '@repo/platform/current';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { getGallery } from '@/lib/db/queries/galleries';
import { PLACEHOLDER } from '@/lib/db/queries/galleries/testFixtures';
import { listSets } from '@/lib/db/queries/photo_sets';
import { getPhotos } from '@/lib/db/queries/photos';
import { createGallery, gallerySettingsOf } from '@/lib/galleries/galleries';
import { photoKeys } from '@/lib/galleries/keys';
import { parseGalleryInput } from '@/lib/galleries/parseGalleryInput';
import { BRANDING_DEFAULTS } from '@/lib/settings/parseBrandingInput';
import { GALLERY_DEFAULTS } from '@/lib/settings/parseGalleryDefaultsInput';
import { makeReadyPhotos } from '@/lib/testing/galleryHarness';
import { adminCookie, jsonRequest, params } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const register = await import('./route');
const complete = await import('./complete/route');
const match = await import('./match/route');

/** Replace with an edited version and reprocess, the routes (plan p05 M5, T5.12, D5.27–D5.29). */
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

async function world(count = 2, delivery: 'public' | 'protected' = 'public') {
  const parsed = parseGalleryInput({ title: 'Shoot', watermark: false, delivery }, { defaults: GALLERY_DEFAULTS, branding: BRANDING_DEFAULTS });
  if (!parsed.ok) throw new Error(parsed.message);
  const { id } = await createGallery(parsed.value, db());
  const [set] = await listSets(id, db());
  const photos = await makeReadyPhotos(testDb.db, id, set!.id, count);
  return { id, setId: set!.id, photos };
}

let n = 0;
const edit = (photoId: string, over: Record<string, unknown> = {}) => {
  n += 1;
  return {
    photoId,
    baseRev: 'abcd2345',
    contentType: 'image/png',
    sha256: (0xe000 + n).toString(16).padStart(64, '0'),
    bytes: { original: 2000, thumb: 120, display: 500 },
    width: 5000,
    height: 3333,
    displayWidth: 2048,
    displayHeight: 1365,
    derivativeExt: 'jpg',
    color: PLACEHOLDER,
    meta: { camera: 'Lightroom' },
    ...over,
  };
};
const reprocess = (photoId: string, over: Record<string, unknown> = {}) => ({
  photoId,
  baseRev: 'abcd2345',
  bytes: { thumb: 90, display: 300 },
  displayWidth: 2560,
  displayHeight: 1707,
  derivativeExt: 'webp',
  color: PLACEHOLDER,
  ...over,
});

type Upload = { url: string; headers: Record<string, string> };
type Registered = { photoId: string; status: string; rev?: string; uploads?: { original?: Upload; thumb: Upload; display: Upload } };
const post = (galleryId: string, body: unknown, c = cookie) =>
  register.POST(jsonRequest(`/api/admin/galleries/${galleryId}/revisions`, body, { cookie: c }), params({ id: galleryId }));
const registered = async (galleryId: string, body: unknown) => ((await (await post(galleryId, body)).json()) as { data: Registered[] }).data;
const finish = async (galleryId: string, photos: { photoId: string; rev: string }[]) =>
  ((await (await complete.POST(jsonRequest(`/api/admin/galleries/${galleryId}/revisions/complete`, { photos }, { cookie }), params({ id: galleryId }))).json()) as {
    data: { done: string[]; failed: { id: string; reason: string }[] };
  }).data;

const tokenOf = async (url: string) => (await verifyBlobToken(new URL(url, 'http://x').searchParams.get('t'), SECRET, Math.floor(Date.now() / 1000)))!;

/** What the browser's PUTs would store: each signed key, with the signed size and type (or `over`). */
async function store(r: Registered, over: { size?: number } = {}) {
  for (const upload of Object.values(r.uploads!)) {
    if (!upload) continue;
    const token = await tokenOf(upload.url);
    const bucket = token.b === 'o' ? 'originals' : 'media';
    await getPlatform().blobs(bucket).put(token.key, new Uint8Array(over.size ?? token.size!), { contentType: token.ct! });
  }
}

const retired = (photoId: string) =>
  all<{ rev: string; state: string; keys: string }>(statement('SELECT rev, state, keys FROM photo_revisions WHERE photo_id = ? ORDER BY state', [photoId]), db());

describe('POST …/revisions (register)', () => {
  it('a replace: three PUTs, the original under its own rev folder; nothing changes on the photo yet', async () => {
    const w = await world();
    const [r] = await registered(w.id, { kind: 'replace', photos: [edit(w.photos[0]!)] });
    expect(r).toMatchObject({ photoId: w.photos[0], status: 'new', rev: expect.stringMatching(/^[a-z2-9]{8}$/) });
    const original = await tokenOf(r!.uploads!.original!.url);
    expect(original).toMatchObject({ op: 'put', b: 'o', key: `galleries/${w.id}/${w.photos[0]}/${r!.rev}/original.png`, size: 2000, ct: 'image/png' });
    expect(await tokenOf(r!.uploads!.thumb.url)).toMatchObject({ b: 'm', key: `galleries/${w.id}/${w.photos[0]}/${r!.rev}/thumb.jpg`, ct: 'image/jpeg', size: 120 });
    const [row] = await getPhotos({ galleryId: w.id, ids: [w.photos[0]!] }, db());
    expect(row).toMatchObject({ rev: 'abcd2345', original_rev: null, replaced_at: null });
  });

  it('the same revision again resumes with the same rev and keys; another format retires it and starts anew', async () => {
    const w = await world();
    const e = edit(w.photos[0]!);
    const [a] = await registered(w.id, { kind: 'replace', photos: [e] });
    const [b] = await registered(w.id, { kind: 'replace', photos: [e] });
    expect(b).toMatchObject({ status: 'resume', rev: a!.rev });
    expect((await tokenOf(b!.uploads!.thumb.url)).key).toBe((await tokenOf(a!.uploads!.thumb.url)).key);
    const [c] = await registered(w.id, { kind: 'replace', photos: [{ ...e, derivativeExt: 'webp' }] });
    expect(c!.status).toBe('new');
    expect(c!.rev).not.toBe(a!.rev);
    expect((await retired(w.photos[0]!)).map((r) => r.state)).toEqual(['pending', 'retired']);
  });

  it('stale, gone, unchanged and duplicate', async () => {
    const w = await world(4);
    const [p0, p1, p2, p3] = w.photos as [string, string, string, string];
    await run(statement(`UPDATE photos SET status = 'deleted' WHERE id = ?`, [p1]), db());
    const sha = (id: string) => first<{ sha256: string }>(statement('SELECT sha256 FROM photos WHERE id = ?', [id]), db());
    const answer = await registered(w.id, {
      kind: 'replace',
      photos: [edit(p0, { baseRev: 'zzzz2222' }), edit(p1), edit(p2, { sha256: (await sha(p2))!.sha256 }), edit(p3, { sha256: (await sha(p0))!.sha256 })],
    });
    expect(answer.map((r) => r.status)).toEqual(['stale', 'gone', 'unchanged', 'duplicate']);
    expect(answer.every((r) => !r.uploads)).toBe(true);
    expect(await all(statement('SELECT 1 FROM photo_revisions'), db())).toEqual([]);
  });

  it('a protected gallery: the new derivatives go to the private bucket too', async () => {
    const w = await world(1, 'protected');
    const [r] = await registered(w.id, { kind: 'reprocess', photos: [reprocess(w.photos[0]!)] });
    expect(r!.uploads!.original).toBeUndefined();
    expect(await tokenOf(r!.uploads!.thumb.url)).toMatchObject({ b: 'o' });
  });

  it.each([
    ['an unknown kind', { kind: 'restore', photos: [] }],
    ['more than 10 photos', { kind: 'reprocess', photos: Array.from({ length: 11 }, () => reprocess(crypto.randomUUID())) }],
    ['a bad base rev', { kind: 'reprocess', photos: [reprocess(crypto.randomUUID(), { baseRev: 'nope' })] }],
    ['a GIF edit', { kind: 'replace', photos: [edit(crypto.randomUUID(), { contentType: 'image/gif' })] }],
    ['camera details over 1024 characters', { kind: 'replace', photos: [edit(crypto.randomUUID(), { meta: { camera: 'x'.repeat(1100) } })] }],
  ])('refuses %s (400, nothing written)', async (_name, body) => {
    const w = await world(1);
    expect((await post(w.id, body)).status).toBe(400);
    expect(await all(statement('SELECT 1 FROM photo_revisions'), db())).toEqual([]);
  });

  it('no session → 401; an unknown gallery → 404', async () => {
    const w = await world(1);
    expect((await post(w.id, { kind: 'reprocess', photos: [reprocess(w.photos[0]!)] }, '')).status).toBe(401);
    expect((await post(crypto.randomUUID(), { kind: 'reprocess', photos: [reprocess(w.photos[0]!)] })).status).toBe(404);
  });
});

describe('POST …/revisions/complete (the swap)', () => {
  it('a replace: swapped at once, the old keys retired, the version bumped, audited, the sweep scheduled; a repeat is done', async () => {
    const w = await world();
    const id = w.photos[0]!;
    const [before] = await getPhotos({ galleryId: w.id, ids: [id] }, db());
    const version = (await getGallery(w.id, db()))!.content_version;
    const [r] = await registered(w.id, { kind: 'replace', photos: [edit(id)] });
    await store(r!);

    expect(await finish(w.id, [{ photoId: id, rev: r!.rev! }])).toEqual({ done: [id], failed: [] });
    const [after] = await getPhotos({ galleryId: w.id, ids: [id] }, db());
    expect(after).toMatchObject({ rev: r!.rev, original_rev: r!.rev, content_type: 'image/png', original_bytes: 2000, bytes: 2620, derivative_ext: 'jpg', width: 5000 });
    expect(after!.replaced_at).not.toBeNull();
    expect(after).toMatchObject({ filename: before!.filename, sort_key: before!.sort_key, taken_at: before!.taken_at });
    expect(after!.processing).toEqual(gallerySettingsOf((await getGallery(w.id, db()))!).processing);
    expect((await getGallery(w.id, db()))!.content_version).toBe(version + 1);

    const rows = await retired(id);
    expect(rows.map((x) => [x.rev, x.state])).toEqual([['abcd2345', 'retired']]);
    const old = photoKeys(before!);
    expect(JSON.parse(rows[0]!.keys)).toEqual({ derivatives: [old.thumb, old.display], originals: [old.original] });

    const audit = await first<{ details: string }>(statement(`SELECT details FROM audit_log WHERE entity_id = ? AND summary LIKE 'Replaced%'`, [w.id]), db());
    expect(JSON.parse(audit!.details)).toEqual({ event: 'replace', count: 1 });
    const job = await first<{ run_after: string }>(statement(`SELECT run_after FROM jobs WHERE kind = 'media.purge' AND status = 'pending'`), db());
    expect(Date.parse(job!.run_after) - Date.now()).toBeGreaterThan(60 * 60 * 1000);

    expect(await finish(w.id, [{ photoId: id, rev: r!.rev! }])).toEqual({ done: [id], failed: [] });
    expect((await getGallery(w.id, db()))!.content_version).toBe(version + 1);
  });

  it('a reprocess: new derivatives and the profile id; the original, its hash and replaced_at stay', async () => {
    const w = await world(1);
    const id = w.photos[0]!;
    const [before] = await getPhotos({ galleryId: w.id, ids: [id] }, db());
    const [r] = await registered(w.id, { kind: 'reprocess', photos: [reprocess(id)] });
    await store(r!);
    expect((await finish(w.id, [{ photoId: id, rev: r!.rev! }])).done).toEqual([id]);
    const [after] = await getPhotos({ galleryId: w.id, ids: [id] }, db());
    expect(after).toMatchObject({ rev: r!.rev, original_rev: null, sha256: before!.sha256, replaced_at: null, display_width: 2560, bytes: before!.original_bytes + 390 });
    expect(after!.processing.id).toBe(gallerySettingsOf((await getGallery(w.id, db()))!).processing.id);
    expect(JSON.parse((await retired(id))[0]!.keys).originals).toEqual([]);
  });

  it('missing objects; a wrong size (its new objects deleted, the pending row kept for a re-PUT)', async () => {
    const w = await world();
    const [a, b] = w.photos as [string, string];
    const [ra, rb] = await registered(w.id, { kind: 'replace', photos: [edit(a), edit(b)] });
    await store(rb!, { size: 7 });
    const answer = await finish(w.id, [
      { photoId: a, rev: ra!.rev! },
      { photoId: b, rev: rb!.rev! },
    ]);
    expect(answer).toEqual({ done: [], failed: [{ id: a, reason: 'UPLOAD_MISSING' }, { id: b, reason: 'UPLOAD_MISMATCH' }] });
    expect(await getPlatform().blobs('media').head((await tokenOf(rb!.uploads!.thumb.url)).key)).toBeNull();
    expect((await retired(b)).map((x) => x.state)).toEqual(['pending']);
    expect((await getPhotos({ galleryId: w.id, ids: [b] }, db()))[0]!.rev).toBe('abcd2345');
  });

  it('a photo replaced meanwhile: STALE, and that pending revision is retired for the sweep', async () => {
    const w = await world(1);
    const id = w.photos[0]!;
    const [r1] = await registered(w.id, { kind: 'reprocess', photos: [reprocess(id)] });
    await store(r1!);
    await run(statement(`UPDATE photos SET rev = 'moved222' WHERE id = ?`, [id]), db());
    expect(await finish(w.id, [{ photoId: id, rev: r1!.rev! }])).toEqual({ done: [], failed: [{ id, reason: 'STALE' }] });
    expect((await retired(id)).map((x) => [x.rev, x.state])).toEqual([[r1!.rev, 'retired']]);
  });

  it('two photos replaced with one file in two drops: the first wins, the second is DUPLICATE and the batch still swaps the first', async () => {
    const w = await world();
    const [a, b] = w.photos as [string, string];
    const sha = 'd'.repeat(64);
    const [ra] = await registered(w.id, { kind: 'replace', photos: [edit(a, { sha256: sha })] });
    const [rb] = await registered(w.id, { kind: 'replace', photos: [edit(b, { sha256: sha })] });
    await store(ra!);
    await store(rb!);
    const answer = await finish(w.id, [
      { photoId: a, rev: ra!.rev! },
      { photoId: b, rev: rb!.rev! },
    ]);
    expect(answer).toEqual({ done: [a], failed: [{ id: b, reason: 'DUPLICATE' }] });
    expect((await retired(b)).map((x) => x.state)).toEqual(['retired']);
  });

  it('an unknown revision is NOT_FOUND', async () => {
    const w = await world(1);
    expect(await finish(w.id, [{ photoId: w.photos[0]!, rev: 'zzzz2222' }])).toEqual({ done: [], failed: [{ id: w.photos[0], reason: 'NOT_FOUND' }] });
  });
});

describe('POST …/revisions/match', () => {
  it('per name: the photo, the candidates, or nothing; with thumbnails', async () => {
    const w = await world(3);
    const [p0, p1, p2] = w.photos as [string, string, string];
    await run(statement(`UPDATE photos SET filename = 'DSC_7.jpg' WHERE id = ?`, [p0]), db());
    await run(statement(`UPDATE photos SET filename = 'dup.jpg' WHERE id IN (?, ?)`, [p1, p2]), db());
    const res = await match.POST(jsonRequest(`/api/admin/galleries/${w.id}/revisions/match`, { names: ['DSC_7-edit.jpg', 'DUP_edited.png', 'other.jpg'] }, { cookie }), params({ id: w.id }));
    const { data } = (await res.json()) as { data: { name: string; photo?: { photoId: string; rev: string; thumb: string | null }; candidates?: { photoId: string }[] }[] };
    expect(data[0]).toMatchObject({ name: 'DSC_7-edit.jpg', photo: { photoId: p0, rev: 'abcd2345', thumb: expect.stringContaining('/api/blobs/read') } });
    expect(data[1]!.candidates!.map((c) => c.photoId).sort()).toEqual([p1, p2].sort());
    expect(data[2]).toEqual({ name: 'other.jpg' });
  });

  it('refuses an empty list (400)', async () => {
    const w = await world(1);
    const res = await match.POST(jsonRequest(`/api/admin/galleries/${w.id}/revisions/match`, { names: [] }, { cookie }), params({ id: w.id }));
    expect(res.status).toBe(400);
  });
});
