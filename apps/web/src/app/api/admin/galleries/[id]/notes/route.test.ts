import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, batch, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { flushDeferred, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { hashPassword } from '@/lib/auth/password';
import type { DrawerVisitor } from '@/lib/proofing/admin';
import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';
import { adminCookie, jsonRequest, params } from '@/lib/testing/routeHarness';
import { TEST_TOTP_KEY_B64 } from '@/lib/testing/twoFactorHarness';

const replyRoute = await import('./route');
const noteRoute = await import('./[noteId]/route');
const drawerRoute = await import('../photos/[photoId]/proofing/route');
const readRoute = await import('../photos/[photoId]/proofing/read/route');
const photosRoute = await import('../photos/route');

/** The studio's side of notes (plan p07 T7.9, D7.14): reply, delete, the drawer, mark read, the grid's note badges. */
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

const at = (minutes: number) => new Date(Date.UTC(2026, 10, 27, 10, minutes)).toISOString();

async function setup() {
  const g = await makeGallery(testDb.db);
  const photos = await makeReadyPhotos(testDb.db, g.id, g.setId, 3);
  const maria = await makeVisitor(testDb.db, g.id, { name: 'Maria', email: 'maria@example.com', hearts: [photos[0]!], now: at(1) });
  const guest = await makeVisitor(testDb.db, g.id, { name: null, now: at(2) });
  return { ...g, photos, maria, guest };
}

async function note(galleryId: string, photoId: string, visitorId: string, body: string, created: string, author: 'visitor' | 'studio' = 'visitor') {
  const id = crypto.randomUUID();
  await run(
    statement('INSERT INTO photo_comments (id, gallery_id, photo_id, visitor_id, author, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, galleryId, photoId, visitorId, author, body, created]),
    db(),
  );
  return id;
}

const reply = (id: string, body: unknown, withCookie = true) =>
  replyRoute.POST(jsonRequest(`/api/admin/galleries/${id}/notes`, body, withCookie ? { cookie } : {}), params({ id }));
const remove = (id: string, noteId: string) => noteRoute.DELETE(jsonRequest(`/api/admin/galleries/${id}/notes/${noteId}`, undefined, { method: 'DELETE', cookie }), params({ id, noteId }));
const drawer = async (id: string, photoId: string, withCookie = true) => {
  const res = await drawerRoute.GET(jsonRequest(`/api/admin/galleries/${id}/photos/${photoId}/proofing`, undefined, withCookie ? { cookie } : {}), params({ id, photoId }));
  return { status: res.status, visitors: res.ok ? ((await res.json()) as { data: { visitors: DrawerVisitor[] } }).data.visitors : null };
};
const markRead = async (id: string, photoId: string) => {
  const res = await readRoute.POST(jsonRequest(`/api/admin/galleries/${id}/photos/${photoId}/proofing/read`, {}, { cookie }), params({ id, photoId }));
  return { status: res.status, data: res.ok ? ((await res.json()) as { data: { marked: number } }).data : null };
};
const comments = () => all<{ id: string; author: string; body: string; visitor_id: string; read_at: string | null }>(statement('SELECT id, author, body, visitor_id, read_at FROM photo_comments ORDER BY created_at'), db());
const audits = () => all<{ action: string; entity: string; entity_id: string; summary: string; details: string }>(statement(`SELECT action, entity, entity_id, summary, details FROM audit_log WHERE entity = 'photo_comments' ORDER BY created_at`), db());

describe('POST …/notes (the studio replies)', () => {
  it('writes the reply into the visitor’s thread with an audit row of ids only', async () => {
    const s = await setup();
    await note(s.id, s.photos[0]!, s.maria.id, 'Brighter please?', at(3));
    const res = await reply(s.id, { photoId: s.photos[0], visitorId: s.maria.id, body: '  Of course, Maria‮ ' });
    expect(res.status).toBe(201);
    const data = ((await res.json()) as { data: { id: string; author: string; body: string } }).data;
    expect(data).toMatchObject({ author: 'studio', body: 'Of course, Maria' });
    expect((await comments()).map((c) => [c.author, c.visitor_id, c.body])).toEqual([
      ['visitor', s.maria.id, 'Brighter please?'],
      ['studio', s.maria.id, 'Of course, Maria'],
    ]);
    const [audit] = await audits();
    expect(audit).toMatchObject({ action: 'create', entity: 'photo_comments', entity_id: data.id });
    expect(JSON.parse(audit!.details)).toEqual({ galleryId: s.id, photoId: s.photos[0], visitorId: s.maria.id });
    expect(`${audit!.summary} ${audit!.details}`).not.toMatch(/Maria|Of course/);
  });

  it('401 without a session; 400 for a bad body; 404 for a photo or visitor of another gallery, nothing written or audited', async () => {
    const s = await setup();
    const other = await makeGallery(testDb.db, 'Other');
    const [foreignPhoto] = await makeReadyPhotos(testDb.db, other.id, other.setId, 1);
    const foreignVisitor = await makeVisitor(testDb.db, other.id);
    expect((await reply(s.id, { photoId: s.photos[0], visitorId: s.maria.id, body: 'x' }, false)).status).toBe(401);
    expect((await reply(s.id, { photoId: s.photos[0], visitorId: s.maria.id, body: '  ' })).status).toBe(400);
    expect((await reply(s.id, { photoId: s.photos[0], visitorId: 'nope', body: 'x' })).status).toBe(400);
    expect((await reply(s.id, { photoId: foreignPhoto, visitorId: s.maria.id, body: 'x' })).status).toBe(404);
    expect((await reply(s.id, { photoId: s.photos[0], visitorId: foreignVisitor.id, body: 'x' })).status).toBe(404);
    expect((await reply(crypto.randomUUID(), { photoId: s.photos[0], visitorId: s.maria.id, body: 'x' })).status).toBe(404);
    expect(await comments()).toEqual([]);
    expect(await audits()).toEqual([]);
  });
});

describe('DELETE …/notes/[noteId]', () => {
  it('deletes a note of any author with an audit row; a note of another gallery or a second delete → 404', async () => {
    const s = await setup();
    const other = await makeGallery(testDb.db, 'Other');
    const [foreignPhoto] = await makeReadyPhotos(testDb.db, other.id, other.setId, 1);
    const foreignVisitor = await makeVisitor(testDb.db, other.id);
    const mine = await note(s.id, s.photos[0]!, s.maria.id, 'Hello', at(3));
    const studio = await note(s.id, s.photos[0]!, s.maria.id, 'Hi', at(4), 'studio');
    const foreign = await note(other.id, foreignPhoto!, foreignVisitor.id, 'Elsewhere', at(5));

    expect((await remove(s.id, mine)).status).toBe(200);
    expect((await remove(s.id, studio)).status).toBe(200);
    expect((await remove(s.id, mine)).status).toBe(404);
    expect((await remove(s.id, foreign)).status).toBe(404);
    expect((await remove(s.id, 'nope')).status).toBe(404);
    expect((await comments()).map((c) => c.id)).toEqual([foreign]);
    expect((await audits()).map((a) => [a.action, a.entity_id, JSON.parse(a.details)])).toEqual([
      ['delete', mine, { galleryId: s.id }],
      ['delete', studio, { galleryId: s.id }],
    ]);
  });
});

describe('GET …/photos/[photoId]/proofing (the drawer)', () => {
  it('everyone who hearted the photo or wrote on it, oldest first, each with their own thread', async () => {
    const s = await setup();
    const ana = await makeVisitor(testDb.db, s.id, { name: 'Ana', hearts: [s.photos[1]!], now: at(3) });
    await note(s.id, s.photos[0]!, s.guest.id, 'Crop?', at(10));
    await note(s.id, s.photos[0]!, s.maria.id, 'Brighter?', at(11));
    await note(s.id, s.photos[0]!, s.maria.id, 'Sure', at(12), 'studio');
    await note(s.id, s.photos[1]!, ana.id, 'Another photo', at(13));

    const { status, visitors } = await drawer(s.id, s.photos[0]!);
    expect(status).toBe(200);
    expect(visitors!.map((v) => [v.label, v.email, v.hearted, v.notes.map((n) => [n.author, n.body])])).toEqual([
      ['Maria', 'maria@example.com', true, [['visitor', 'Brighter?'], ['studio', 'Sure']]],
      ['Guest 1', null, false, [['visitor', 'Crop?']]],
    ]);
    expect((await drawer(s.id, s.photos[2]!)).visitors).toEqual([]);
  });

  it('401 without a session; 404 for a bad id or an unknown gallery', async () => {
    const s = await setup();
    expect((await drawer(s.id, s.photos[0]!, false)).status).toBe(401);
    expect((await drawer(s.id, 'nope')).status).toBe(404);
    expect((await drawer(crypto.randomUUID(), s.photos[0]!)).status).toBe(404);
  });
});

describe('POST …/photos/[photoId]/proofing/read and the grid’s note badges', () => {
  it('marks the photo’s visitor notes read (only those) and the badge goes unread → read; a photo without notes has none', async () => {
    const s = await setup();
    await note(s.id, s.photos[0]!, s.maria.id, 'One', at(3));
    await note(s.id, s.photos[0]!, s.guest.id, 'Two', at(4));
    await note(s.id, s.photos[0]!, s.maria.id, 'Reply', at(5), 'studio');
    await note(s.id, s.photos[1]!, s.maria.id, 'Elsewhere', at(6));

    const badges = async () => {
      const res = await photosRoute.GET(jsonRequest(`/api/admin/galleries/${s.id}/photos?set_id=${s.setId}`, undefined, { cookie }), params({ id: s.id }));
      return Object.fromEntries(((await res.json()) as { data: { id: string; notes: string }[] }).data.map((p) => [p.id, p.notes]));
    };
    expect(await badges()).toEqual({ [s.photos[0]!]: 'unread', [s.photos[1]!]: 'unread', [s.photos[2]!]: 'none' });

    expect(await markRead(s.id, s.photos[0]!)).toEqual({ status: 200, data: { marked: 2 } });
    expect(await markRead(s.id, s.photos[0]!)).toEqual({ status: 200, data: { marked: 0 } });
    expect((await comments()).map((c) => [c.body, c.read_at !== null])).toEqual([
      ['One', true],
      ['Two', true],
      ['Reply', false],
      ['Elsewhere', false],
    ]);
    expect(await badges()).toEqual({ [s.photos[0]!]: 'read', [s.photos[1]!]: 'unread', [s.photos[2]!]: 'none' });
    expect((await markRead(crypto.randomUUID(), s.photos[0]!)).status).toBe(404);
  });
});

describe('retouch requests in the drawer and on the grid (T7.10, D7.15, D7.19)', () => {
  const retouch = (galleryId: string, photoId: string, visitorId: string, kind: string, created: string) =>
    statement('INSERT INTO retouch_requests (visitor_id, photo_id, kind, gallery_id, created_at) VALUES (?, ?, ?, ?, ?)', [visitorId, photoId, kind, galleryId, created]);

  it('the drawer lists each visitor’s kinds (labelled; "Other" for one no longer listed), and a visitor who only asked a retouch is there', async () => {
    const s = await setup();
    const ana = await makeVisitor(testDb.db, s.id, { name: 'Ana', now: at(3) });
    await batch(
      [
        retouch(s.id, s.photos[0]!, s.maria.id, 'crop', at(10)),
        retouch(s.id, s.photos[0]!, s.maria.id, 'black-white', at(11)),
        retouch(s.id, s.photos[0]!, ana.id, 'sepia-tone', at(12)),
        retouch(s.id, s.photos[1]!, ana.id, 'brighter', at(13)),
      ],
      db(),
    );
    const { visitors } = await drawer(s.id, s.photos[0]!);
    expect(visitors!.map((v) => [v.label, v.hearted, v.retouch, v.notes.length])).toEqual([
      ['Maria', true, [{ kind: 'crop', label: 'Crop tighter' }, { kind: 'black-white', label: 'Black & white' }], 0],
      ['Ana', false, [{ kind: 'sepia-tone', label: 'Other' }], 0],
    ]);
  });

  it('the grid counts the distinct kinds asked for each photo of the page', async () => {
    const s = await setup();
    await batch(
      [
        retouch(s.id, s.photos[0]!, s.maria.id, 'crop', at(10)),
        retouch(s.id, s.photos[0]!, s.guest.id, 'crop', at(11)),
        retouch(s.id, s.photos[0]!, s.guest.id, 'skin', at(12)),
        retouch(s.id, s.photos[2]!, s.guest.id, 'brighter', at(13)),
      ],
      db(),
    );
    const res = await photosRoute.GET(jsonRequest(`/api/admin/galleries/${s.id}/photos?set_id=${s.setId}`, undefined, { cookie }), params({ id: s.id }));
    const counts = Object.fromEntries(((await res.json()) as { data: { id: string; retouch: number }[] }).data.map((p) => [p.id, p.retouch]));
    expect(counts).toEqual({ [s.photos[0]!]: 2, [s.photos[1]!]: 0, [s.photos[2]!]: 1 });
  });
});
