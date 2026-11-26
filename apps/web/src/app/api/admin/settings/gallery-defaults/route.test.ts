import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { getSiteSetting, upsertSiteSettingStatement } from '@/lib/db/queries/site_settings';
import { readGalleryDefaults, readStoredGalleryDefaults } from '@/lib/settings/galleryDefaults';
import { GALLERY_DEFAULTS } from '@/lib/settings/parseGalleryDefaultsInput';
import { adminCookie, jsonRequest } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const { PATCH } = await import('./route');

let testDb: TestDb;
let passwordHash: string;
const db = () => ({ db: testDb.db });

beforeAll(async () => {
  testDb = await createTestDb();
  passwordHash = await hashPassword('a-long-test-password-123', 1_000);
});
beforeEach(() => {
  useTestPlatform({
    db: testDb.db,
    env: { ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: passwordHash, HASH_SALT: 'salt', TOTP_ENCRYPTION_KEY: TEST_TOTP_KEY_B64 },
  });
});
afterEach(async () => {
  await flushDeferred();
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const DEFAULTS = {
  ...GALLERY_DEFAULTS,
  purpose: 'sharing',
  display: { selection: { longEdge: 1800, quality: 70 }, sharing: { longEdge: 2560, quality: 85 } },
  access: 'password',
};
const save = (cookie: string, body: unknown, headers?: Record<string, string>) =>
  PATCH(jsonRequest('/api/admin/settings/gallery-defaults', body, { method: 'PATCH', cookie, headers }));
const audits = () => all<{ details: string }>(statement("SELECT details FROM audit_log WHERE entity_id = 'gallery_defaults'"), db());
const TEXT_WATERMARK = { kind: 'text', text: 'N', font: 'sans', ink: 'light', position: 'center', size: 20, opacity: 50, margin: 2 };

describe('PATCH /api/admin/settings/gallery-defaults', () => {
  it('needs a session (401) and the same origin (403), before anything is written', async () => {
    expect((await save('', DEFAULTS)).status).toBe(401);
    const cookie = await adminCookie(passwordHash, testDb.db);
    expect((await save(cookie, DEFAULTS, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect(await getSiteSetting('gallery_defaults', db())).toBeNull();
  });

  it('saves without a code; the reader returns it; audited with the changed field names only', async () => {
    await run(upsertSiteSettingStatement('watermark', TEXT_WATERMARK), db());
    const cookie = await adminCookie(passwordHash, testDb.db);
    const res = await save(cookie, DEFAULTS);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: DEFAULTS });
    expect(await readGalleryDefaults(db())).toEqual(DEFAULTS);
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.details)).toEqual({ fields: ['access', 'display', 'purpose'] });
  });

  it('the photographer’s watermark choice is kept as saved while the watermark is none (read as off)', async () => {
    const cookie = await adminCookie(passwordHash, testDb.db);
    await save(cookie, { ...DEFAULTS, watermarkSelection: true });
    expect((await readStoredGalleryDefaults(db())).watermarkSelection).toBe(true);
    expect((await readGalleryDefaults(db())).watermarkSelection).toBe(false);
  });

  it.each([
    ['purpose', { purpose: 'portfolio' }],
    ['display.selection', { display: { selection: { longEdge: 300, quality: 75 } } }],
    ['display.sharing', { display: { sharing: { longEdge: 2048, quality: 99 } } }],
    ['thumb', { thumb: { longEdge: 5000, quality: 70 } }],
    ['display.selection', { thumb: { longEdge: 1600, quality: 70 } }],
    ['watermarkSelection', { watermarkSelection: 'yes' }],
    ['access', { access: 'public' }],
    ['delivery', { delivery: 'protected' }],
  ])('%s invalid → 400 on that field, nothing saved', async (field, body) => {
    const cookie = await adminCookie(passwordHash, testDb.db);
    const res = await save(cookie, body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { details: { field: string } }).details.field).toBe(field);
    expect(await getSiteSetting('gallery_defaults', db())).toBeNull();
  });
});
