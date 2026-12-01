import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { all, batch, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';

import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';

import { countGalleryNotes, insertStudioReplyStatement, insertVisitorNoteStatement, listPageNoteStates, listThread, NOTES_PER_DIGEST_CAP, photoTakesNotes, THREAD_LIMIT } from '.';

/** The notes' SQL (plan p07 D7.14): the guarded inserts, the bounded reads. The routes' tests cover the rest. */
let testDb: TestDb;
const opts = () => ({ db: testDb.db });

beforeAll(async () => {
  testDb = await createTestDb();
});
afterEach(() => testDb.reset());
afterAll(() => testDb.dispose());

const HOUR = '2026-11-27T10:00:00.000Z';
const at = (seconds: number) => new Date(Date.parse(HOUR) + seconds * 1000).toISOString();

async function fill(galleryId: string, photoId: string, visitorId: string, count: number, from = 0) {
  const rows = Array.from({ length: count }, (_, i) => statement('INSERT INTO photo_comments (id, gallery_id, photo_id, visitor_id, author, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    crypto.randomUUID(),
    galleryId,
    photoId,
    visitorId,
    'visitor',
    `n${from + i}`,
    at(from + i),
  ]));
  for (let i = 0; i < rows.length; i += 100) await batch(rows.slice(i, i + 100), opts());
}

async function setup() {
  const g = await makeGallery(testDb.db);
  const photos = await makeReadyPhotos(testDb.db, g.id, g.setId, 3);
  const maria = await makeVisitor(testDb.db, g.id, { name: 'Maria' });
  return { ...g, photos, maria };
}

describe('photo_comments', () => {
  it('a thread is the 100 most recent, oldest first', async () => {
    const s = await setup();
    await fill(s.id, s.photos[0]!, s.maria.id, THREAD_LIMIT + 5);
    const thread = await listThread({ galleryId: s.id, photoId: s.photos[0]!, visitorId: s.maria.id }, opts());
    expect(thread).toHaveLength(THREAD_LIMIT);
    expect([thread[0]!.body, thread.at(-1)!.body]).toEqual(['n5', `n${THREAD_LIMIT + 4}`]);
  });

  it.each([
    ['a hidden photo', 'UPDATE photos SET hidden = 1 WHERE id = ?'],
    ['a photo not ready', `UPDATE photos SET status = 'uploading' WHERE id = ?`],
  ])('a visitor note on %s is 0 changes', async (_label, sql) => {
    const s = await setup();
    await run(statement(sql, [s.photos[0]!]), opts());
    const [res] = await batch([insertVisitorNoteStatement({ id: crypto.randomUUID(), galleryId: s.id, photoId: s.photos[0]!, visitorId: s.maria.id, body: 'x', now: at(0) })], opts());
    expect(res!.changes).toBe(0);
    expect(await photoTakesNotes({ galleryId: s.id, photoId: s.photos[0]! }, opts())).toBe(false);
    expect(await photoTakesNotes({ galleryId: s.id, photoId: s.photos[1]! }, opts())).toBe(true);
  });

  it('a studio reply needs a photo that is not deleted and a visitor of the gallery', async () => {
    const s = await setup();
    const reply = (photoId: string, visitorId: string) =>
      batch([insertStudioReplyStatement({ id: crypto.randomUUID(), galleryId: s.id, photoId, visitorId, body: 'x', now: at(0) })], opts()).then(([r]) => r!.changes);
    await run(statement('UPDATE photos SET hidden = 1 WHERE id = ?', [s.photos[1]!]), opts());
    await run(statement(`UPDATE photos SET status = 'deleted', sha256 = NULL WHERE id = ?`, [s.photos[2]!]), opts());
    expect(await reply(s.photos[0]!, s.maria.id)).toBe(1);
    // A hidden photo still takes the studio's answer: the thread is still there.
    expect(await reply(s.photos[1]!, s.maria.id)).toBe(1);
    expect(await reply(s.photos[2]!, s.maria.id)).toBe(0);
    expect(await reply(s.photos[0]!, crypto.randomUUID())).toBe(0);
  });

  it('the digest counts visitor notes in [from, to), capped one past the cap', async () => {
    const s = await setup();
    const other = await makeVisitor(testDb.db, s.id, { name: 'Ana' });
    await fill(s.id, s.photos[0]!, s.maria.id, 3);
    await fill(s.id, s.photos[1]!, other.id, 2, 3600);
    const to = at(3600);
    expect(await countGalleryNotes({ galleryId: s.id, from: HOUR, to }, opts())).toEqual({ notes: 3, people: 1 });
    expect(await countGalleryNotes({ galleryId: s.id, from: HOUR, to: at(7200) }, opts())).toEqual({ notes: 5, people: 2 });
  });

  it('the digest count stops at the cap + 1', async () => {
    const s = await setup();
    await fill(s.id, s.photos[0]!, s.maria.id, NOTES_PER_DIGEST_CAP + 3);
    expect((await countGalleryNotes({ galleryId: s.id, from: HOUR, to: at(7200) }, opts())).notes).toBe(NOTES_PER_DIGEST_CAP + 1);
  }, 60_000); // 1,003 rows in one batch: past the default 15 s when the whole node project runs at once

  it('a page’s note states: only photos between the first and last sort key, unread while a visitor note is unread', async () => {
    const s = await setup();
    await fill(s.id, s.photos[0]!, s.maria.id, 1);
    await fill(s.id, s.photos[1]!, s.maria.id, 1, 10);
    await fill(s.id, s.photos[2]!, s.maria.id, 1, 20);
    await run(statement('UPDATE photo_comments SET read_at = ? WHERE photo_id = ?', [at(30), s.photos[1]!]), opts());
    const keys = await all<{ id: string; sort_key: string }>(statement('SELECT id, sort_key FROM photos WHERE gallery_id = ? ORDER BY sort_key', [s.id]), opts());
    expect(keys.map((k) => k.id)).toEqual(s.photos);
    const states = await listPageNoteStates({ galleryId: s.id, setId: s.setId, from: keys[0]!.sort_key, to: keys[1]!.sort_key }, opts());
    expect(Object.fromEntries(states.map((r) => [r.photo_id, r.unread]))).toEqual({ [s.photos[0]!]: 1, [s.photos[1]!]: 0 });
  });
});
