import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { batch, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import type { DownloadEventView } from '@/lib/downloads/admin';
import { makeGallery, makeVisitor } from '@/lib/testing/galleryHarness';
import { adminCookie, jsonRequest, params } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const route = await import('./route');

/** The manager's Downloads tab (plan p09 D9.11): admin only, newest first, 50 a page with a cursor. */
let testDb: TestDb;
let passwordHash: string;
let cookie: string;
const db = () => ({ db: testDb.db });

beforeAll(async () => {
  testDb = await createTestDb();
  passwordHash = await hashPassword('a-long-test-password-123', 1_000);
});
beforeEach(async () => {
  useTestPlatform({ db: testDb.db, env: { ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: passwordHash, HASH_SALT: 'salt', TOTP_ENCRYPTION_KEY: TEST_TOTP_KEY_B64 } });
  cookie = await adminCookie(passwordHash, testDb.db);
});
afterEach(async () => {
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

type Json = { data?: DownloadEventView[]; next?: string | null; errorCode?: string };
const get = async (id: string, query = '', c: string | null = cookie) => {
  const res = await route.GET(jsonRequest(`/api/admin/galleries/${id}/downloads${query}`, undefined, { cookie: c ?? undefined }), params({ id }));
  return { status: res.status, json: (await res.json()) as Json, cache: res.headers.get('cache-control') };
};
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const event = (galleryId: string, visitorId: string, minutes: number, over: { kind?: string; size?: string; setId?: string; photos?: number; bytes?: number } = {}) =>
  statement('INSERT INTO download_events (id, gallery_id, visitor_id, kind, size, set_id, photo_count, bytes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
    crypto.randomUUID(),
    galleryId,
    visitorId,
    over.kind ?? 'single',
    over.size ?? 'full',
    over.setId ?? null,
    over.photos ?? 1,
    over.bytes ?? 0,
    at(minutes),
    at(minutes + 1),
  ]);

describe('GET /api/admin/galleries/[id]/downloads', () => {
  it('needs a session; 404 for a bad, unknown or deleted gallery; 400 for a bad cursor', async () => {
    const g = await makeGallery(testDb.db);
    expect((await get(g.id, '', null)).status).toBe(401);
    expect((await get('nope')).status).toBe(404);
    expect((await get(crypto.randomUUID())).status).toBe(404);
    expect((await get(g.id, '?cursor=yesterday')).status).toBe(400);
    await run(statement('UPDATE galleries SET deleted_at = ? WHERE id = ?', [at(0), g.id]), db());
    expect((await get(g.id)).status).toBe(404);
  });

  it('nothing yet: an empty page, never cached', async () => {
    const g = await makeGallery(testDb.db);
    const res = await get(g.id);
    expect(res.json).toEqual({ data: [], next: null });
    expect(res.cache).toContain('no-store');
  });

  it('one row per action, the label as the studio sees it (email under a name), the set’s name', async () => {
    const g = await makeGallery(testDb.db);
    const maria = await makeVisitor(testDb.db, g.id, { name: 'Maria', email: 'maria@example.com', now: at(0) });
    const jonas = await makeVisitor(testDb.db, g.id, { name: null, email: 'jonas@example.com', now: at(0) });
    await batch([event(g.id, maria.id, 1, { kind: 'set', setId: g.setId, photos: 120, bytes: 3_000_000_000 }), event(g.id, jonas.id, 2, { size: 'web' })], db());
    const { json } = await get(g.id);
    expect(json.data).toEqual([
      expect.objectContaining({ visitor: 'jonas@example.com', email: null, kind: 'single', size: 'web', setName: null, photos: 1, bytes: 0, createdAt: at(2) }),
      expect.objectContaining({ visitor: 'Maria', email: 'maria@example.com', kind: 'set', size: 'full', setName: 'Photos', photos: 120, bytes: 3_000_000_000, updatedAt: at(2) }),
    ]);
    expect(json.next).toBeNull();
  });

  it('50 a page; next follows on to the rest', async () => {
    const g = await makeGallery(testDb.db);
    const v = await makeVisitor(testDb.db, g.id, { now: at(0) });
    await batch(Array.from({ length: 53 }, (_, i) => event(g.id, v.id, i + 1)), db());
    const first = await get(g.id);
    expect(first.json.data).toHaveLength(50);
    expect(first.json.data![0]!.createdAt).toBe(at(53));
    expect(first.json.next).toMatch(/^2026-12-01T\d{2}:\d{2}:\d{2}\.\d{3}Z\|[0-9a-f-]{36}$/);
    const second = await get(g.id, `?cursor=${encodeURIComponent(first.json.next!)}`);
    expect(second.json.data!.map((e) => e.createdAt)).toEqual([at(3), at(2), at(1)]);
    expect(second.json.next).toBeNull();
  });
});
