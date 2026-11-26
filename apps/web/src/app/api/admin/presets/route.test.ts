import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import { insertGalleryStatement } from '@/lib/db/queries/galleries';
import { galleryInsert, uuid } from '@/lib/db/queries/galleries/testFixtures';
import { listPresets } from '@/lib/db/queries/presets';
import { BUILTIN_PRESETS, EMPTY_PRESET } from '@/lib/settings/presets';
import { adminCookie, jsonRequest, params } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const { GET, POST } = await import('./route');
const { PATCH, DELETE } = await import('./[id]/route');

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
  await flushDeferred();
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

type Preset = { id: string; name: string; builtin: boolean; settings: Record<string, unknown> };
const list = async (c = cookie) => GET(jsonRequest('/api/admin/presets', undefined, { cookie: c }));
const create = (body: unknown, c = cookie, headers?: Record<string, string>) => POST(jsonRequest('/api/admin/presets', body, { cookie: c, headers }));
const patch = (id: string, body: unknown) => PATCH(jsonRequest(`/api/admin/presets/${id}`, body, { method: 'PATCH', cookie }), params({ id }));
const remove = (id: string) => DELETE(jsonRequest(`/api/admin/presets/${id}`, undefined, { method: 'DELETE', cookie }), params({ id }));
const data = async <T,>(res: Response) => ((await res.json()) as { data: T }).data;
const audits = () => all<{ action: string; details: string }>(statement("SELECT action, details FROM audit_log WHERE entity = 'presets' ORDER BY created_at"), db());

describe('/api/admin/presets', () => {
  it('needs a session (401) and the same origin for a write (403), before anything is written', async () => {
    expect((await list('')).status).toBe(401);
    expect((await create({ name: 'A' }, '')).status).toBe(401);
    expect((await create({ name: 'A' }, cookie, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect(await listPresets(db())).toEqual([]);
  });

  it('lists the built-ins first (code), then the studio’s own in creation order', async () => {
    await create({ name: 'Sofia weddings', settings: { grid: 'square' } });
    const presets = await data<Preset[]>(await list());
    expect(presets.map((p) => p.id).slice(0, BUILTIN_PRESETS.length)).toEqual(BUILTIN_PRESETS.map((p) => p.id));
    expect(presets.at(-1)).toMatchObject({ name: 'Sofia weddings', builtin: false, settings: { ...EMPTY_PRESET, grid: 'square' } });
  });

  it('create: unknown fields are dropped, never stored (no password, no watermark image); audited without the name', async () => {
    const res = await create({ name: 'Private', settings: { access: 'password', password: 'river-stone-42', watermarkImage: { key: 'branding/watermarks/x.png' } } });
    expect(res.status).toBe(201);
    const [row] = await listPresets(db());
    expect(row!.settings).toEqual({ ...EMPTY_PRESET, access: 'password' });
    expect(JSON.stringify(await all(statement('SELECT * FROM presets'), db()))).not.toMatch(/river-stone|watermarks/);
    expect((await audits()).map((a) => a.action)).toEqual(['create']);
    expect(JSON.stringify(await audits())).not.toContain('Private');
  });

  it.each([
    [{ name: '' }, 'name'],
    [{ name: 'Wedding' }, 'name'],
    [{ name: 'A', settings: { grid: 'carousel' } }, 'settings.grid'],
  ])('%j → 400 on %s', async (body, field) => {
    const res = await create(body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { details: { field: string } }).details.field).toBe(field);
  });

  it('a taken name (whatever its case) → 409 PRESET_NAME_TAKEN', async () => {
    await create({ name: 'Studio' });
    const res = await create({ name: 'STUDIO' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ errorCode: 'PRESET_NAME_TAKEN', details: { field: 'name' } });
  });
});

describe('POST /api/admin/presets from a gallery (plan p05 T5.10)', () => {
  it('reads the stored gallery’s choices; never its password, watermark image, title or client', async () => {
    const id = uuid('9a11e7');
    const watermark = { kind: 'image', key: 'branding/watermarks/0b6f4a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.png', width: 400, height: 100, contentType: 'image/png', position: 'center', size: 20, opacity: 50, margin: 2 };
    const settings = {
      processing: { display: { longEdge: 1800, quality: 72 }, thumb: { longEdge: 640, quality: 68 }, watermark, ext: 'webp' },
      theme: 'dark',
      accent: 'plum',
      font: 'modern',
      grid: 'square',
      sort: 'taken',
      welcome: 'Hello!',
    };
    await run(insertGalleryStatement(galleryInsert({ id, access: 'password', passwordSealed: 'v1:sealed-secret', settings })), db());
    const res = await create({ name: 'From Maria', galleryId: id });
    expect(res.status).toBe(201);
    expect((await listPresets(db()))[0]!.settings).toEqual({
      purpose: 'selection',
      access: 'password',
      display: { longEdge: 1800, quality: 72 },
      thumb: { longEdge: 640, quality: 68 },
      watermark: true,
      theme: 'dark',
      accent: 'plum',
      font: 'modern',
      grid: 'square',
      sort: 'taken',
      welcome: 'Hello!',
    });
    expect(JSON.stringify(await all(statement('SELECT * FROM presets'), db()))).not.toMatch(/sealed-secret|branding\/watermarks|Maria &|maria@/);
  });

  it('an unknown or malformed gallery id → 404, nothing saved', async () => {
    expect((await create({ name: 'X', galleryId: uuid('9a11e7') })).status).toBe(404);
    expect((await create({ name: 'X', galleryId: 'nope' })).status).toBe(404);
    expect(await listPresets(db())).toEqual([]);
  });
});

describe('/api/admin/presets/[id]', () => {
  it('editing a built-in creates the studio’s copy "<name> (custom)" (201); the built-in stays as shipped', async () => {
    const res = await patch('builtin:wedding', { settings: { ...BUILTIN_PRESETS[0]!.settings, theme: 'dark' } });
    expect(res.status).toBe(201);
    const copy = await data<Preset>(res);
    expect(copy).toMatchObject({ name: 'Wedding (custom)', builtin: false, settings: { theme: 'dark', grid: 'justified' } });
    const presets = await data<Preset[]>(await list());
    expect(presets.find((p) => p.id === 'builtin:wedding')!.settings.theme).toBeNull();
    expect(presets.filter((p) => !p.builtin)).toHaveLength(1);
  });

  it('a named copy of a built-in takes the name', async () => {
    expect(await data<Preset>(await patch('builtin:event', { name: 'Corporate events' }))).toMatchObject({ name: 'Corporate events', settings: { purpose: 'sharing' } });
  });

  it('rename and change a studio preset (200), audited with the field names', async () => {
    const created = await data<Preset>(await create({ name: 'A' }));
    const res = await patch(created.id, { name: 'B', settings: { sort: 'taken' } });
    expect(res.status).toBe(200);
    expect((await listPresets(db()))[0]).toMatchObject({ name: 'B', settings: { ...EMPTY_PRESET, sort: 'taken' } });
    expect(JSON.parse((await audits()).at(-1)!.details)).toEqual({ fields: ['name', 'settings'] });
  });

  it('delete: a studio preset goes; a built-in → 409; an unknown → 404; a malformed id → 404 before SQL', async () => {
    const created = await data<Preset>(await create({ name: 'A' }));
    expect((await remove(created.id)).status).toBe(200);
    expect(await listPresets(db())).toEqual([]);
    expect(await (await remove('builtin:wedding')).json()).toMatchObject({ errorCode: 'PRESET_BUILTIN' });
    expect((await remove(created.id)).status).toBe(404);
    expect((await remove('not-an-id')).status).toBe(404);
    expect((await patch('builtin:nope', { name: 'x' })).status).toBe(404);
  });
});
