import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { getSiteSetting } from '@/lib/db/queries/site_settings';
import { readBranding } from '@/lib/settings/branding';
import { BRANDING_DEFAULTS } from '@/lib/settings/parseBrandingInput';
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

const BRANDING = { accent: 'plum', theme: 'dark', font: 'modern', grid: 'justified' };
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
});
