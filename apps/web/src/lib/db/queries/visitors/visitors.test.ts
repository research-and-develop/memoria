import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { all, batch, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';

import { makeGallery, makeVisitor } from '@/lib/testing/galleryHarness';

import { insertSystemListsStatement } from '../favorite_lists';
import { softDeleteGalleryStatement } from '../galleries';
import { countVisitorsSince, getVisitor, insertVisitorStatement, listGalleryVisitors, updateVisitorIdentityStatement } from './index';

/** `visitors` and `favorite_lists` (plan p07 D7.3, D7.23): identify's rows and their schema rules. */
let testDb: TestDb;
const opts = () => ({ db: testDb.db });
beforeAll(async () => {
  testDb = await createTestDb();
});
afterEach(() => testDb.reset());
afterAll(() => testDb.dispose());

const NOW = '2026-11-27T10:00:00.000Z';
const lists = (visitorId: string) =>
  all<{ kind: string }>(statement('SELECT kind FROM favorite_lists WHERE visitor_id = ? ORDER BY kind', [visitorId]), opts());

async function identify(galleryId: string, over: { name?: string | null; email?: string | null; now?: string } = {}) {
  const id = crypto.randomUUID();
  const [visitor, system] = await batch(
    [
      insertVisitorStatement({ id, galleryId, mvId: null, name: over.name === undefined ? 'Maria' : over.name, email: over.email ?? null, now: over.now ?? NOW }),
      insertSystemListsStatement({ visitorId: id, galleryId, favouritesId: crypto.randomUUID(), rejectedId: crypto.randomUUID(), now: over.now ?? NOW }),
    ],
    opts(),
  );
  return { id, changes: [visitor!.changes, system!.changes] };
}

describe('visitors', () => {
  it('identify in a published gallery: one visitor and its two system lists', async () => {
    const g = await makeGallery(testDb.db);
    await makeVisitor(testDb.db, g.id); // publishes
    const v = await identify(g.id, { name: 'Jonas', email: 'jonas@example.com' });
    expect(v.changes).toEqual([1, 2]);
    expect(await lists(v.id)).toEqual([{ kind: 'favourites' }, { kind: 'rejected' }]);
    expect(await getVisitor({ id: v.id, galleryId: g.id }, opts())).toMatchObject({ name: 'Jonas', email: 'jonas@example.com', guest_no: null });
  });

  it('a draft or a deleted gallery gets no visitor and no lists (no FK error either)', async () => {
    const draft = await makeGallery(testDb.db);
    expect((await identify(draft.id)).changes).toEqual([0, 0]);
    const gone = await makeGallery(testDb.db);
    await makeVisitor(testDb.db, gone.id);
    await run(softDeleteGalleryStatement({ id: gone.id, now: NOW }), opts());
    expect((await identify(gone.id)).changes).toEqual([0, 0]);
  });

  it('an id of another gallery reads as null; a second favourites list is refused (uq_favorite_lists_system)', async () => {
    const a = await makeGallery(testDb.db);
    const b = await makeGallery(testDb.db);
    const v = await makeVisitor(testDb.db, a.id);
    expect(await getVisitor({ id: v.id, galleryId: b.id }, opts())).toBeNull();
    await expect(
      run(statement(`INSERT INTO favorite_lists (id, gallery_id, visitor_id, kind) VALUES (?, ?, ?, 'favourites')`, [crypto.randomUUID(), a.id, v.id]), opts()),
    ).rejects.toThrow(/UNIQUE/);
    // A list of another gallery for this visitor: the composite FK.
    await expect(
      run(statement(`INSERT INTO favorite_lists (id, gallery_id, visitor_id, kind, name) VALUES (?, ?, ?, 'named', 'Album')`, [crypto.randomUUID(), b.id, v.id]), opts()),
    ).rejects.toThrow(/FOREIGN KEY/);
  });

  it.each([
    ['a 61-character name', { name: 'x'.repeat(61) }],
    ['an empty name', { name: '' }],
    ['a 2-character email', { email: 'a@' }],
  ])('%s is refused by the schema', async (_label, over) => {
    const g = await makeGallery(testDb.db);
    await makeVisitor(testDb.db, g.id);
    await expect(identify(g.id, over)).rejects.toThrow(/CHECK/);
  });

  it.each([
    ['a named list without a name', (g: string, v: string) => statement(`INSERT INTO favorite_lists (id, gallery_id, visitor_id, kind) VALUES (?, ?, ?, 'named')`, [crypto.randomUUID(), g, v])],
    ['a submitted rejected list', (_g: string, v: string) => statement(`UPDATE favorite_lists SET submitted_at = ? WHERE visitor_id = ? AND kind = 'rejected'`, [NOW, v])],
    ['a share token on the favourites list', (_g: string, v: string) => statement(`UPDATE favorite_lists SET share_token = ? WHERE visitor_id = ? AND kind = 'favourites'`, ['abcdefghijklmnopqrstuv', v])],
  ])('%s is refused by the schema', async (_label, build) => {
    const g = await makeGallery(testDb.db);
    const v = await makeVisitor(testDb.db, g.id);
    await expect(run(build(g.id, v.id), opts())).rejects.toThrow(/CHECK/);
  });

  it('Guest N numbers only the visitors without a name or an email, in arrival order (D7.23)', async () => {
    const g = await makeGallery(testDb.db);
    await makeVisitor(testDb.db, g.id, { name: 'Maria', now: '2026-11-27T09:00:00.000Z' });
    await identify(g.id, { name: null, now: '2026-11-27T10:00:00.000Z' });
    await identify(g.id, { name: null, email: 'ana@example.com', now: '2026-11-27T11:00:00.000Z' });
    await identify(g.id, { name: null, now: '2026-11-27T12:00:00.000Z' });
    const listed = await listGalleryVisitors(g.id, opts());
    expect(listed.map((v) => [v.name ?? v.email ?? 'guest', v.guest_no])).toEqual([
      ['guest', 2],
      ['ana@example.com', null],
      ['guest', 1],
      ['Maria', null],
    ]);
  });

  it('counts the day’s visitors up to the cap + 1; the identity update keeps what it is not given', async () => {
    const g = await makeGallery(testDb.db);
    const v = await makeVisitor(testDb.db, g.id, { name: null, now: '2026-11-27T09:00:00.000Z' });
    await identify(g.id, { now: '2026-11-27T10:00:00.000Z' });
    await identify(g.id, { now: '2026-11-27T11:00:00.000Z' });
    expect(await countVisitorsSince({ galleryId: g.id, since: '2026-11-27T09:30:00.000Z', cap: 500 }, opts())).toBe(2);
    expect(await countVisitorsSince({ galleryId: g.id, since: '2026-11-27T00:00:00.000Z', cap: 1 }, opts())).toBe(2);

    await run(updateVisitorIdentityStatement({ id: v.id, galleryId: g.id, name: null, email: 'maria@example.com', now: NOW }), opts());
    await run(updateVisitorIdentityStatement({ id: v.id, galleryId: g.id, name: 'Maria', email: null, now: NOW }), opts());
    expect(await getVisitor({ id: v.id, galleryId: g.id }, opts())).toMatchObject({ name: 'Maria', email: 'maria@example.com', updated_at: NOW });
  });
});
