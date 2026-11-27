import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { getGallery } from '@/lib/db/queries/galleries';
import { createGallery } from '@/lib/galleries/galleries';
import { parseGallerySettings } from '@/lib/galleries/gallerySettings';
import { parseGalleryInput } from '@/lib/galleries/parseGalleryInput';
import type { ProofingOverview } from '@/lib/proofing/admin';
import { BRANDING_DEFAULTS } from '@/lib/settings/parseBrandingInput';
import { GALLERY_DEFAULTS } from '@/lib/settings/parseGalleryDefaultsInput';
import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';
import { adminCookie, jsonRequest, params } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const proofingRoute = await import('./route');
const galleryRoute = await import('../route');
const photosRoute = await import('../photos/route');

/** The studio side of proofing (plan p07 T7.8): the Proofing card, the heart badges, the settings and the delete warning's count. */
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

const overview = async (id: string, withCookie = true) => {
  const res = await proofingRoute.GET(jsonRequest(`/api/admin/galleries/${id}/proofing`, undefined, withCookie ? { cookie } : {}), params({ id }));
  return { status: res.status, data: res.ok ? ((await res.json()) as { data: ProofingOverview }).data : null };
};
const at = (minutes: number) => new Date(Date.UTC(2026, 10, 27, 10, minutes)).toISOString();
const patch = (id: string, body: unknown) => galleryRoute.PATCH(jsonRequest(`/api/admin/galleries/${id}`, body, { method: 'PATCH', cookie }), params({ id }));
const settingsOf = async (id: string) => parseGallerySettings((await getGallery(id, db()))!.settings).value;

describe('GET …/proofing (the Proofing card)', () => {
  it('401 without a session; 404 for a non-UUID or an unknown gallery', async () => {
    const g = await makeGallery(testDb.db);
    expect((await overview(g.id, false)).status).toBe(401);
    expect((await overview('nope')).status).toBe(404);
    expect((await overview(crypto.randomUUID())).status).toBe(404);
  });

  it('a selection gallery without visitors: on by purpose, no number, nobody yet', async () => {
    const g = await makeGallery(testDb.db);
    expect(await overview(g.id)).toEqual({ status: 200, data: { on: true, included: null, visitors: [], more: false } });
  });

  it('one row per visitor, newest first: the label (name, else email, else Guest N), the visible count, the status and the note', async () => {
    const g = await makeGallery(testDb.db);
    const photos = await makeReadyPhotos(testDb.db, g.id, g.setId, 4);
    await run(statement('UPDATE photos SET hidden = 1 WHERE id = ?', [photos[3]!]), db());
    const maria = await makeVisitor(testDb.db, g.id, { name: 'Maria', email: 'maria@example.com', hearts: photos, submit: true, now: at(1) });
    await run(statement('UPDATE favorite_lists SET note = ?, last_submitted_at = submitted_at WHERE id = ?', ['These, please', maria.favouritesId]), db());
    const guest = await makeVisitor(testDb.db, g.id, { name: null, hearts: [photos[0]!], now: at(2) });
    const mail = await makeVisitor(testDb.db, g.id, { name: null, email: 'jonas@example.com', now: at(3) });
    const reopened = await makeVisitor(testDb.db, g.id, { name: 'Ana', hearts: photos.slice(0, 2), now: at(4) });
    await run(statement('UPDATE favorite_lists SET reopened_at = ?, last_submitted_at = ? WHERE id = ?', [at(5), at(4), reopened.favouritesId]), db());
    await patch(g.id, { proofing: { included: 2 } });

    const { data } = await overview(g.id);
    expect(data).toMatchObject({ on: true, included: 2, more: false });
    expect(data!.visitors).toEqual([
      expect.objectContaining({ id: reopened.id, label: 'Ana', email: null, photos: 2, status: 'reopened', submittedAt: at(4), note: null }),
      expect.objectContaining({ id: mail.id, label: 'jonas@example.com', email: null, photos: 0, status: 'choosing', submittedAt: null }),
      expect.objectContaining({ id: guest.id, label: 'Guest 1', email: null, photos: 1, status: 'choosing' }),
      // Four hearts, one of them on a hidden photo: the client sees three.
      expect.objectContaining({ id: maria.id, label: 'Maria', email: 'maria@example.com', photos: 3, status: 'submitted', note: 'These, please' }),
    ]);
  });

  it('a sharing gallery with no visitors is off; switched on, it lists them', async () => {
    const parsed = parseGalleryInput({ title: 'Final', purpose: 'sharing', watermark: false }, { defaults: GALLERY_DEFAULTS, branding: BRANDING_DEFAULTS });
    if (!parsed.ok) throw new Error(parsed.message);
    const { id } = await createGallery(parsed.value, db());
    expect((await overview(id)).data).toMatchObject({ on: false, visitors: [] });
    await patch(id, { proofing: { enabled: true } });
    expect((await overview(id)).data).toMatchObject({ on: true });
  });
});

describe('the heart badges (D7.19)', () => {
  it('each photo of the page counts the visitors whose favourites hold it; rejected lists and other galleries do not count', async () => {
    const g = await makeGallery(testDb.db);
    const other = await makeGallery(testDb.db);
    const [a, b, c] = await makeReadyPhotos(testDb.db, g.id, g.setId, 3);
    const [x] = await makeReadyPhotos(testDb.db, other.id, other.setId, 1);
    await makeVisitor(testDb.db, g.id, { hearts: [a!, b!] });
    const two = await makeVisitor(testDb.db, g.id, { name: 'Ana', hearts: [a!] });
    await run(statement('INSERT INTO favorites (list_id, photo_id, gallery_id) VALUES (?, ?, ?)', [two.rejectedId, c!, g.id]), db());
    await makeVisitor(testDb.db, other.id, { hearts: [x!] });

    const res = await photosRoute.GET(jsonRequest(`/api/admin/galleries/${g.id}/photos?set_id=${g.setId}`, undefined, { cookie }), params({ id: g.id }));
    const page = ((await res.json()) as { data: { id: string; hearts: number }[] }).data;
    expect(Object.fromEntries(page.map((p) => [p.id, p.hearts]))).toEqual({ [a!]: 2, [b!]: 1, [c!]: 0 });
  });
});

describe('the proofing settings (T7.8)', () => {
  it('a new gallery stores what New gallery sent', async () => {
    const parsed = parseGalleryInput(
      { title: 'Shoot', watermark: false, proofing: { enabled: true, included: 50, filenames: true }, identify: 'either' },
      { defaults: GALLERY_DEFAULTS, branding: BRANDING_DEFAULTS },
    );
    if (!parsed.ok) throw new Error(parsed.message);
    const { id } = await createGallery(parsed.value, db());
    expect(await settingsOf(id)).toMatchObject({ proofing: { enabled: true, mode: 'favourites', included: 50, notes: true, retouch: true, filenames: true }, identify: 'either' });
  });

  it('PATCH merges the fields sent and moves the content version; null clears a field to its default', async () => {
    const g = await makeGallery(testDb.db);
    const version = async () => (await getGallery(g.id, db()))!.content_version;
    const v0 = await version();
    expect((await patch(g.id, { proofing: { included: 40, filenames: true }, identify: 'none' })).status).toBe(200);
    expect(await settingsOf(g.id)).toMatchObject({ proofing: { enabled: null, included: 40, filenames: true, notes: true }, identify: 'none' });
    expect(await version()).toBeGreaterThan(v0);
    await patch(g.id, { proofing: { enabled: false, included: null } });
    expect(await settingsOf(g.id)).toMatchObject({ proofing: { enabled: false, included: null, filenames: true }, identify: 'none' });
    expect((await patch(g.id, { proofing: { included: 0 } })).status).toBe(400);
  });

  it('the gallery view carries the submitted selections (the delete card warns about them)', async () => {
    const g = await makeGallery(testDb.db);
    const [p] = await makeReadyPhotos(testDb.db, g.id, g.setId, 1);
    await makeVisitor(testDb.db, g.id, { hearts: [p!], submit: true });
    await makeVisitor(testDb.db, g.id, { name: 'Ana', hearts: [p!] });
    const res = await galleryRoute.GET(jsonRequest(`/api/admin/galleries/${g.id}`, undefined, { cookie }), params({ id: g.id }));
    expect(((await res.json()) as { data: { submittedSelections: number } }).data.submittedSelections).toBe(1);
  });
});
