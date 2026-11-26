import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { getSiteSetting } from '@/lib/db/queries/site_settings';
import { readEmailTexts } from '@/lib/settings/emailTexts';
import { adminCookie, jsonRequest } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const { PATCH } = await import('./route');
const { POST: PREVIEW } = await import('./preview/route');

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
    env: { ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: passwordHash, HASH_SALT: 'salt', TOTP_ENCRYPTION_KEY: TEST_TOTP_KEY_B64, APP_NAME: 'North Light' },
  });
});
afterEach(async () => {
  await flushDeferred();
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const TEXTS = { 'gallery.ready': { subject: 'Photos: {gallery}', intro: 'Dear {client},\n\n<i>Enjoy</i>.', signOff: 'Niko' } };
const save = (cookie: string, body: unknown, headers?: Record<string, string>) =>
  PATCH(jsonRequest('/api/admin/settings/email-texts', body, { method: 'PATCH', cookie, headers }));
const preview = (cookie: string, body: unknown) => PREVIEW(jsonRequest('/api/admin/settings/email-texts/preview', body, { cookie }));
const audits = () => all<{ details: string }>(statement("SELECT details FROM audit_log WHERE entity_id = 'email_texts'"), db());

describe('PATCH /api/admin/settings/email-texts', () => {
  it('needs a session (401) and the same origin (403), before anything is written', async () => {
    expect((await save('', TEXTS)).status).toBe(401);
    const cookie = await adminCookie(passwordHash, testDb.db);
    expect((await save(cookie, TEXTS, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect(await getSiteSetting('email_texts', db())).toBeNull();
  });

  it('saves without a code; the reader returns it; audited with field names, never the words', async () => {
    const cookie = await adminCookie(passwordHash, testDb.db);
    const res = await save(cookie, TEXTS);
    expect(res.status).toBe(200);
    expect(await readEmailTexts(db())).toEqual(TEXTS);
    const rows = await audits();
    expect(JSON.parse(rows[0]!.details)).toEqual({ fields: ['gallery.ready.subject', 'gallery.ready.intro', 'gallery.ready.signOff'] });
    expect(rows[0]!.details).not.toContain('Niko');
    await save(cookie, TEXTS);
    expect(await audits()).toHaveLength(1);
  });

  it.each([
    [{ 'gallery.ready': { subject: 'For {client}' } }, 'gallery.ready.subject'],
    [{ 'gallery.ready': { intro: 'Hi {name}' } }, 'gallery.ready.intro'],
  ])('%j → 400 on %s, nothing saved', async (body, field) => {
    const cookie = await adminCookie(passwordHash, testDb.db);
    const res = await save(cookie, body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { details: { field: string } }).details.field).toBe(field);
    expect(await getSiteSetting('email_texts', db())).toBeNull();
  });
});

describe('POST /api/admin/settings/email-texts/preview', () => {
  it('renders the DRAFT words with the sample gallery, escaped, without saving; links use this site without a website address', async () => {
    const cookie = await adminCookie(passwordHash, testDb.db);
    const res = await preview(cookie, TEXTS);
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: { subject: string; html: string; text: string } };
    expect(data.subject).toBe('Photos: Maria & Jonas');
    expect(data.text).toContain('Dear Maria,\n\n<i>Enjoy</i>.');
    expect(data.html).toContain('&lt;i&gt;Enjoy&lt;/i&gt;');
    expect(data.html).toMatch(/href="https?:\/\/[^"/]+\/g\/maria-jonas-sample"/);
    expect(await getSiteSetting('email_texts', db())).toBeNull();
  });

  it('needs a session; refuses a draft the save would refuse', async () => {
    expect((await preview('', TEXTS)).status).toBe(401);
    const cookie = await adminCookie(passwordHash, testDb.db);
    expect((await preview(cookie, { 'gallery.ready': { subject: '{client}' } })).status).toBe(400);
  });
});
