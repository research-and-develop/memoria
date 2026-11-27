import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';

import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';

import { listSetPhotos } from '../photos';
import { countPageHearts } from '../favorites';
import { countSubmittedSelections, listVisitorSelections } from './index';

/** The studio's proofing reads (plan p07 T7.8, D7.19): selections per visitor, submitted ones, a page's hearts. */
let testDb: TestDb;
const opts = () => ({ db: testDb.db });
beforeAll(async () => {
  testDb = await createTestDb();
});
afterEach(() => testDb.reset());
afterAll(() => testDb.dispose());

const at = (minutes: number) => new Date(Date.UTC(2026, 10, 27, 10, minutes)).toISOString();

describe('listVisitorSelections', () => {
  it('each visitor’s favourites, newest first, counting only the ready visible photos; another gallery’s are not there', async () => {
    const g = await makeGallery(testDb.db);
    const other = await makeGallery(testDb.db);
    const photos = await makeReadyPhotos(testDb.db, g.id, g.setId, 3);
    await run(statement('UPDATE photos SET hidden = 1 WHERE id = ?', [photos[2]!]), opts());
    const first = await makeVisitor(testDb.db, g.id, { hearts: photos, submit: true, now: at(1) });
    const second = await makeVisitor(testDb.db, g.id, { name: 'Ana', now: at(2) });
    await makeVisitor(testDb.db, other.id, { now: at(3) });
    await run(statement('UPDATE photos SET status = ? WHERE id = ?', ['deleted', photos[1]!]), opts());

    expect(await listVisitorSelections(g.id, opts())).toEqual([
      { visitor_id: second.id, submitted_at: null, last_submitted_at: null, reopened_at: null, note: null, photos: 0 },
      { visitor_id: first.id, submitted_at: at(1), last_submitted_at: null, reopened_at: null, note: null, photos: 1 },
    ]);
  });
});

describe('countSubmittedSelections', () => {
  it('counts the submitted favourites lists of the gallery only', async () => {
    const g = await makeGallery(testDb.db);
    const other = await makeGallery(testDb.db);
    const [p] = await makeReadyPhotos(testDb.db, g.id, g.setId, 1);
    const [q] = await makeReadyPhotos(testDb.db, other.id, other.setId, 1);
    expect(await countSubmittedSelections(g.id, opts())).toBe(0);
    await makeVisitor(testDb.db, g.id, { hearts: [p!], submit: true });
    await makeVisitor(testDb.db, g.id, { name: 'Ana', hearts: [p!], submit: true });
    await makeVisitor(testDb.db, g.id, { name: 'Iva', hearts: [p!] });
    await makeVisitor(testDb.db, other.id, { hearts: [q!], submit: true });
    expect(await countSubmittedSelections(g.id, opts())).toBe(2);
  });
});

describe('countPageHearts', () => {
  it('only the photos between the page’s first and last sort key, of that set and gallery', async () => {
    const g = await makeGallery(testDb.db);
    const photos = await makeReadyPhotos(testDb.db, g.id, g.setId, 4);
    await makeVisitor(testDb.db, g.id, { hearts: photos });
    await makeVisitor(testDb.db, g.id, { name: 'Ana', hearts: [photos[1]!] });
    const page = await listSetPhotos({ galleryId: g.id, setId: g.setId }, opts());
    const [, second, third] = page;
    const hearts = await countPageHearts({ galleryId: g.id, setId: g.setId, from: second!.sort_key, to: third!.sort_key }, opts());
    const expected: Record<string, number> = { [second!.id]: second!.id === photos[1] ? 2 : 1, [third!.id]: third!.id === photos[1] ? 2 : 1 };
    expect(Object.fromEntries(hearts.map((h) => [h.photo_id, h.hearts]))).toEqual(expected);
    const elsewhere = await makeGallery(testDb.db, 'Other');
    expect(await countPageHearts({ galleryId: elsewhere.id, setId: g.setId, from: page[0]!.sort_key, to: page[3]!.sort_key }, opts())).toEqual([]);
  });
});
