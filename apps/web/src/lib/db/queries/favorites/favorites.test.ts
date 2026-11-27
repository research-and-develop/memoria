import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { all, batch, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';

import { PHOTO_DEPENDENT_DELETES, PHOTO_LOCK_CONDITION } from '@/lib/galleries/photoDependents';
import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';

import { softDeleteGalleryStatement } from '../galleries';
import { bulkDeleteStatement, bulkHideStatement } from '../photos';
import { countLockedPhotos } from './index';

/** `favorites`, `retouch_requests`, `photo_comments` (plan p07): the schema, the lock, the purge deletes. */
let testDb: TestDb;
const opts = () => ({ db: testDb.db });
beforeAll(async () => {
  testDb = await createTestDb();
});
afterEach(() => testDb.reset());
afterAll(() => testDb.dispose());

const NOW = '2026-11-27T10:00:00.000Z';
const count = async (table: string, photoId: string) =>
  (await all<{ n: number }>(statement(`SELECT count(*) AS n FROM ${table} WHERE photo_id = ?`, [photoId]), opts()))[0]!.n;
const retouch = (visitorId: string, photoId: string, galleryId: string, kind = 'black-white') =>
  statement('INSERT INTO retouch_requests (visitor_id, photo_id, kind, gallery_id) VALUES (?, ?, ?, ?)', [visitorId, photoId, kind, galleryId]);
const note = (visitorId: string, photoId: string, galleryId: string, over: { author?: string; body?: string; readAt?: string | null } = {}) =>
  statement('INSERT INTO photo_comments (id, gallery_id, photo_id, visitor_id, author, body, read_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    crypto.randomUUID(),
    galleryId,
    photoId,
    visitorId,
    over.author ?? 'visitor',
    over.body ?? 'Can this be brighter?',
    over.readAt ?? null,
  ]);

describe('proofing rows', () => {
  it('a heart, a retouch request or a note on another gallery’s photo is refused (composite FKs)', async () => {
    const a = await makeGallery(testDb.db);
    const b = await makeGallery(testDb.db);
    const [foreign] = await makeReadyPhotos(testDb.db, b.id, b.setId, 1);
    const v = await makeVisitor(testDb.db, a.id);
    await expect(
      run(statement('INSERT INTO favorites (list_id, photo_id, gallery_id) VALUES (?, ?, ?)', [v.favouritesId, foreign!, a.id]), opts()),
    ).rejects.toThrow(/FOREIGN KEY/);
    await expect(run(statement('INSERT INTO favorites (list_id, photo_id, gallery_id) VALUES (?, ?, ?)', [v.favouritesId, foreign!, b.id]), opts())).rejects.toThrow(
      /FOREIGN KEY/,
    );
    await expect(run(retouch(v.id, foreign!, a.id), opts())).rejects.toThrow(/FOREIGN KEY/);
    await expect(run(note(v.id, foreign!, a.id), opts())).rejects.toThrow(/FOREIGN KEY/);
  });

  it.each([
    ['a retouch kind with capitals', (v: string, p: string, g: string) => retouch(v, p, g, 'Black-White')],
    ['a 25-character retouch kind', (v: string, p: string, g: string) => retouch(v, p, g, 'a'.repeat(25))],
    ['a note of 1001 characters', (v: string, p: string, g: string) => note(v, p, g, { body: 'x'.repeat(1001) })],
    ['an empty note', (v: string, p: string, g: string) => note(v, p, g, { body: '' })],
    ['an author that is neither', (v: string, p: string, g: string) => note(v, p, g, { author: 'admin' })],
    ['a studio reply marked read', (v: string, p: string, g: string) => note(v, p, g, { author: 'studio', readAt: NOW })],
  ])('%s is refused by the schema', async (_label, build) => {
    const g = await makeGallery(testDb.db);
    const [photo] = await makeReadyPhotos(testDb.db, g.id, g.setId, 1);
    const v = await makeVisitor(testDb.db, g.id);
    await expect(run(build(v.id, photo!, g.id), opts())).rejects.toThrow(/CHECK/);
  });
});

describe('the lock (D7.11)', () => {
  it('counts only photos in a SUBMITTED favourites list', async () => {
    const g = await makeGallery(testDb.db);
    const [a, b, c] = await makeReadyPhotos(testDb.db, g.id, g.setId, 3);
    await makeVisitor(testDb.db, g.id, { hearts: [a!, b!], submit: true });
    await makeVisitor(testDb.db, g.id, { hearts: [b!, c!] }); // still choosing
    expect(await countLockedPhotos([a!, b!, c!], opts())).toBe(2);
    expect(await countLockedPhotos([c!], opts())).toBe(0);
  });

  it('the statement condition keeps a locked photo even when the pre-check ran before the submit', async () => {
    const g = await makeGallery(testDb.db);
    const [a, b] = await makeReadyPhotos(testDb.db, g.id, g.setId, 2);
    await makeVisitor(testDb.db, g.id, { hearts: [a!], submit: true });
    const [hidden] = await batch([bulkHideStatement({ galleryId: g.id, ids: [a!, b!], hidden: true, batchNow: NOW, unless: PHOTO_LOCK_CONDITION })], opts());
    expect(hidden!.changes).toBe(1);
    const [deleted] = await batch([bulkDeleteStatement({ galleryId: g.id, ids: [a!], batchNow: NOW, unless: PHOTO_LOCK_CONDITION })], opts());
    expect(deleted!.changes).toBe(0);
    const rows = await all<{ id: string; status: string; hidden: number }>(statement('SELECT id, status, hidden FROM photos WHERE id IN (?, ?)', [a!, b!]), opts());
    expect(rows.find((r) => r.id === a)).toMatchObject({ status: 'ready', hidden: 0 });
    expect(rows.find((r) => r.id === b)).toMatchObject({ hidden: 1 });
  });
});

describe('the purges’ dependent deletes (D7.12)', () => {
  async function withProofing() {
    const g = await makeGallery(testDb.db);
    const [photo] = await makeReadyPhotos(testDb.db, g.id, g.setId, 1);
    const v = await makeVisitor(testDb.db, g.id, { hearts: [photo!] });
    await batch([retouch(v.id, photo!, g.id), note(v.id, photo!, g.id)], opts());
    return { g, photo: photo! };
  }
  const dependents = async (photo: string) => [await count('favorites', photo), await count('retouch_requests', photo), await count('photo_comments', photo)];
  const purge = (photo: string) => batch(PHOTO_DEPENDENT_DELETES.map((build) => build([photo])), opts());

  it('leave the rows of a live photo alone', async () => {
    const { photo } = await withProofing();
    await purge(photo);
    expect(await dependents(photo)).toEqual([1, 1, 1]);
  });

  it('delete the rows of a deleted photo, and of every photo of a deleted gallery', async () => {
    const one = await withProofing();
    await run(statement(`UPDATE photos SET status = 'deleted' WHERE id = ?`, [one.photo]), opts());
    await purge(one.photo);
    expect(await dependents(one.photo)).toEqual([0, 0, 0]);

    const two = await withProofing();
    await run(softDeleteGalleryStatement({ id: two.g.id, now: NOW }), opts());
    await purge(two.photo);
    expect(await dependents(two.photo)).toEqual([0, 0, 0]);
  });
});
