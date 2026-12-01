import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { getGallery, softDeleteGalleryStatement } from '@/lib/db/queries/galleries';
import { makeGallery } from '@/lib/testing/galleryHarness';
import { adminCookie, jsonRequest, params } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const route = await import('./route');

/** The download PIN, studio side (plan p09 D9.6, D9.11): read, set, change, remove; sealed and versioned. */
let testDb: TestDb;
let passwordHash: string;
let cookie: string;
const db = () => ({ db: testDb.db });
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));

beforeAll(async () => {
  testDb = await createTestDb();
  passwordHash = await hashPassword('a-long-test-password-123', 1_000);
});
beforeEach(async () => {
  useTestPlatform({
    db: testDb.db,
    env: { ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: passwordHash, HASH_SALT: 'salt', TOTP_ENCRYPTION_KEY: TEST_TOTP_KEY_B64, SETTINGS_ENCRYPTION_KEY: KEY },
  });
  cookie = await adminCookie(passwordHash, testDb.db);
});
afterEach(async () => {
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

type Json = { data?: { pin: string | null; version?: number }; errorCode?: string };
const call = async (method: 'GET' | 'PUT' | 'DELETE', id: string, body?: unknown, c = cookie) => {
  const handler = route[method];
  const res = await handler(jsonRequest(`/api/admin/galleries/${id}/download-pin`, body, { method, cookie: c }), params({ id }));
  return { status: res.status, json: (await res.json()) as Json, cache: res.headers.get('cache-control') };
};
const sealedPin = async (id: string) =>
  (await all<{ download_pin_sealed: string | null }>(statement('SELECT download_pin_sealed FROM galleries WHERE id = ?', [id]), db()))[0]!.download_pin_sealed;

describe('download PIN route', () => {
  it('no PIN at first; set, read, change and remove it, each bumping the version; never cached', async () => {
    const g = await makeGallery(testDb.db);
    expect((await call('GET', g.id)).json.data).toEqual({ pin: null });

    const set = await call('PUT', g.id, { pin: '4721' });
    expect(set.json.data).toEqual({ pin: '4721', version: 1 });
    expect(set.cache).toContain('no-store');
    const sealed = await sealedPin(g.id);
    expect(sealed).not.toBeNull();
    expect(sealed).not.toContain('4721');
    expect(await getGallery(g.id, db())).toMatchObject({ has_download_pin: true, download_pin_version: 1 });
    expect((await call('GET', g.id)).json.data).toEqual({ pin: '4721' });

    expect((await call('PUT', g.id, { pin: '0007' })).json.data).toEqual({ pin: '0007', version: 2 });
    expect((await call('GET', g.id)).json.data).toEqual({ pin: '0007' });

    expect((await call('DELETE', g.id)).json.data).toEqual({ pin: null, version: 3 });
    expect(await getGallery(g.id, db())).toMatchObject({ has_download_pin: false, download_pin_version: 3 });
    expect(await sealedPin(g.id)).toBeNull();
  });

  it('audits each change without the PIN', async () => {
    const g = await makeGallery(testDb.db);
    await call('PUT', g.id, { pin: '4721' });
    await call('DELETE', g.id);
    const rows = await all<{ summary: string; details: string }>(statement(`SELECT summary, details FROM audit_log WHERE entity_id = ? AND summary LIKE '%PIN%' ORDER BY created_at, summary`, [g.id]), db());
    expect(rows.map((r) => r.summary).sort()).toEqual(['Removed the download PIN', 'Set the download PIN']);
    for (const r of rows) expect(r.details).not.toContain('4721');
  });

  it.each([['472'], ['47210'], ['abcd'], [4721]])('refuses %j (400, nothing written)', async (pin) => {
    const g = await makeGallery(testDb.db);
    const res = await call('PUT', g.id, { pin });
    expect(res.status).toBe(400);
    expect(await sealedPin(g.id)).toBeNull();
  });

  it('a deleted or unknown gallery is 404; no admin session is 401', async () => {
    const g = await makeGallery(testDb.db);
    await run(softDeleteGalleryStatement({ id: g.id, now: new Date().toISOString() }), db());
    expect((await call('PUT', g.id, { pin: '4721' })).status).toBe(404);
    expect((await call('GET', g.id)).status).toBe(404);
    expect((await call('GET', crypto.randomUUID())).status).toBe(404);
    expect((await call('GET', 'not-a-uuid')).status).toBe(404);
    expect((await call('GET', g.id, undefined, '')).status).toBe(401);
  });
});
