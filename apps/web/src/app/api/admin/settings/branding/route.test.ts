import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { getPlatform } from '@repo/platform/current';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { getSiteSetting } from '@/lib/db/queries/site_settings';
import { readBranding } from '@/lib/settings/branding';
import { BRANDING_DEFAULTS } from '@/lib/settings/parseBrandingInput';
import { adminCookie, jsonRequest } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const { PATCH } = await import('./route');
const { POST: MINT } = await import('./logo/upload/route');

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
    env: { ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: passwordHash, HASH_SALT: 'salt', TOTP_ENCRYPTION_KEY: TEST_TOTP_KEY_B64, ...DEV },
  });
});
afterEach(async () => {
  await flushDeferred();
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const DEV = { NEXTJS_ENV: 'development', MEDIA_DEV_SIGNING_SECRET: 'd'.repeat(32) };
const NO_LOGO = { light: null, dark: null };
const BRANDING = { accent: 'plum', theme: 'dark', font: 'modern', grid: 'justified', logo: NO_LOGO };
const LOGO_KEY = 'branding/logos/0b6f4a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.png';
const LOGO = { key: LOGO_KEY, width: 600, height: 200, contentType: 'image/png' };
const mint = (cookie: string, body: unknown) => MINT(jsonRequest('/api/admin/settings/branding/logo/upload', body, { cookie }));
const store = (key: string, contentType: string, size = 1000) => getPlatform().blobs().put(key, new Uint8Array(size), { contentType });
const save = (cookie: string, body: unknown, headers?: Record<string, string>) =>
  PATCH(jsonRequest('/api/admin/settings/branding', body, { method: 'PATCH', cookie, headers }));
const audits = () => all<{ details: string }>(statement("SELECT details FROM audit_log WHERE entity_id = 'branding'"), db());

describe('PATCH /api/admin/settings/branding', () => {
  it('needs a session (401) and the same origin (403), before anything is written', async () => {
    expect((await save('', BRANDING)).status).toBe(401);
    const cookie = await adminCookie(passwordHash, testDb.db);
    expect((await save(cookie, BRANDING, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect(await getSiteSetting('branding', db())).toBeNull();
  });

  it('saves without a code; the reader returns it; audited with the changed field names only', async () => {
    const cookie = await adminCookie(passwordHash, testDb.db);
    const res = await save(cookie, BRANDING);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ data: BRANDING });
    expect(await readBranding(db())).toEqual(BRANDING);
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.details)).toEqual({ fields: ['accent', 'font', 'grid', 'theme'] });
    expect(rows[0]!.details).not.toContain('plum');
  });

  it('saving the same branding again writes no audit row', async () => {
    const cookie = await adminCookie(passwordHash, testDb.db);
    await save(cookie, BRANDING);
    await save(cookie, BRANDING);
    expect(await audits()).toHaveLength(1);
  });

  it('a missing field is its default', async () => {
    const cookie = await adminCookie(passwordHash, testDb.db);
    const res = await save(cookie, { accent: 'navy' });
    expect(await res.json()).toEqual({ data: { ...BRANDING_DEFAULTS, accent: 'navy' } });
  });

  it.each([
    ['accent', { accent: 'neon' }],
    ['theme', { theme: 'sepia' }],
    ['font', { font: 'comic' }],
    ['grid', { grid: 'carousel' }],
  ])('an unknown %s → 400 on that field, nothing saved', async (field, body) => {
    const cookie = await adminCookie(passwordHash, testDb.db);
    const res = await save(cookie, body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { details: { field: string } }).details.field).toBe(field);
    expect(await getSiteSetting('branding', db())).toBeNull();
  });

  describe('the logo (T4.8)', () => {
    it('an uploaded logo is checked with head() and saved; a removed one needs no check', async () => {
      const cookie = await adminCookie(passwordHash, testDb.db);
      await store(LOGO_KEY, 'image/png');
      expect((await save(cookie, { ...BRANDING, logo: { light: LOGO, dark: null } })).status).toBe(200);
      expect((await readBranding(db())).logo).toEqual({ light: LOGO, dark: null });
      expect((await save(cookie, BRANDING)).status).toBe(200);
      expect((await readBranding(db())).logo).toEqual(NO_LOGO);
    });

    it.each([
      ['not uploaded', null, 'UPLOAD_MISSING'],
      ['another type', 'image/webp', 'UPLOAD_INVALID'],
    ])('%s → 400 %s on the logo field, nothing saved', async (_label, storedType, code) => {
      const cookie = await adminCookie(passwordHash, testDb.db);
      if (storedType) await store(LOGO_KEY, storedType);
      const res = await save(cookie, { ...BRANDING, logo: { light: LOGO, dark: null } });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ errorCode: code, details: { field: 'logo' } });
      expect(await getSiteSetting('branding', db())).toBeNull();
    });

    it('over 1 MB at head() → 400 UPLOAD_INVALID', async () => {
      const cookie = await adminCookie(passwordHash, testDb.db);
      await store(LOGO_KEY, 'image/png', 1024 * 1024 + 1);
      expect(await (await save(cookie, { ...BRANDING, logo: { light: LOGO, dark: null } })).json()).toMatchObject({ errorCode: 'UPLOAD_INVALID' });
    });

    it('a key of another shape is refused by the parser (400 on logo)', async () => {
      const cookie = await adminCookie(passwordHash, testDb.db);
      const res = await save(cookie, { ...BRANDING, logo: { light: { ...LOGO, key: 'galleries/x/original.png' }, dark: null } });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { details: { field: string } }).details.field).toBe('logo');
    });

    it('production without the public media domain: a new logo → 409 MEDIA_DOMAIN_REQUIRED', async () => {
      useTestPlatform({ db: testDb.db, env: { ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: passwordHash, HASH_SALT: 'salt', TOTP_ENCRYPTION_KEY: TEST_TOTP_KEY_B64 } });
      const cookie = await adminCookie(passwordHash, testDb.db);
      const res = await save(cookie, { ...BRANDING, logo: { light: LOGO, dark: null } });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ errorCode: 'MEDIA_DOMAIN_REQUIRED' });
    });

    it('mint: needs a session; PNG or WebP of at most 1 MB; a key under branding/logos/', async () => {
      expect((await mint('', { contentType: 'image/png', size: 10 })).status).toBe(401);
      const cookie = await adminCookie(passwordHash, testDb.db);
      expect((await mint(cookie, { contentType: 'image/svg+xml', size: 10 })).status).toBe(400);
      expect((await mint(cookie, { contentType: 'image/png', size: 1024 * 1024 + 1 })).status).toBe(400);
      const res = await mint(cookie, { contentType: 'image/webp', size: 1000 });
      expect(res.status).toBe(200);
      const { data } = (await res.json()) as { data: { key: string; upload: { url: string; method: string } } };
      expect(data.key).toMatch(/^branding\/logos\/[0-9a-f-]{36}\.webp$/);
      expect(data.upload.method).toBe('PUT');
    });
  });
});
