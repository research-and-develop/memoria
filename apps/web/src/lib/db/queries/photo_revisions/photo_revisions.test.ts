import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { all, batch, first, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';

import { getPhotos, swapPhotoRevisionStatement, type PhotoSwap } from '@/lib/db/queries/photos';
import { photoPurgeableSql } from '@/lib/db/queries/photos/purgeable';
import { makeGallery, makeReadyPhotos } from '@/lib/testing/galleryHarness';

import {
  deletePendingAfterSwapStatement,
  deletePhotoRevisionsStatement,
  deleteSweptRevisionsStatement,
  getPendingRevisions,
  listPhotoRevisionKeys,
  listSweepableRevisions,
  nextRevisionSweepAt,
  retirePendingStatement,
  retireSwappedStatement,
  upsertPendingStatement,
  type RevisionKeys,
} from '.';

/** Photo revisions (plan p05 M5, D5.27–D5.29): pending and retired rows, the chained swap, the sweep. */
let testDb: TestDb;
const opts = () => ({ db: testDb.db });

beforeAll(async () => {
  testDb = await createTestDb();
});
afterEach(() => testDb.reset());
afterAll(() => testDb.dispose());

const T0 = '2026-12-02T10:00:00.000Z';
const at = (minutes: number) => new Date(Date.parse(T0) + minutes * 60_000).toISOString();
const NEW_KEYS: RevisionKeys = { derivatives: ['n/thumb.webp', 'n/display.webp'], originals: ['n/original.jpg'] };
const OLD_KEYS: RevisionKeys = { derivatives: ['o/thumb.webp', 'o/display.webp'], originals: ['o/original.jpg'] };

async function fixture(count = 1) {
  const g = await makeGallery(testDb.db);
  const ids = await makeReadyPhotos(testDb.db, g.id, g.setId, count);
  return { galleryId: g.id, ids };
}

const pending = (photoId: string, galleryId: string, over: Partial<Parameters<typeof upsertPendingStatement>[0]> = {}) =>
  upsertPendingStatement({
    photoId,
    galleryId,
    rev: 'newrev22',
    kind: 'replace',
    baseRev: 'abcd2345',
    declared: { sha256: 'x' },
    keys: NEW_KEYS,
    now: T0,
    ...over,
  });

const swap = (photoId: string, galleryId: string, over: Partial<PhotoSwap> = {}): PhotoSwap => ({
  photoId,
  galleryId,
  baseRev: 'abcd2345',
  rev: 'newrev22',
  derivativeExt: 'jpg',
  displayWidth: 2048,
  displayHeight: 1365,
  color: '#112233',
  processing: { id: 'profile2' },
  bytes: 7_000_000,
  batchNow: at(5),
  ...over,
});

const replaceOriginal = (sha256: string) => ({
  originalRev: 'newrev22',
  contentType: 'image/png' as const,
  originalBytes: 6_000_000,
  width: 5000,
  height: 3333,
  sha256,
  meta: { camera: 'edited' },
});

/** The three statements complete runs per photo, in order. */
const swapChain = (s: PhotoSwap, kind: 'replace' | 'reprocess' = 'replace') => [
  swapPhotoRevisionStatement(s),
  retireSwappedStatement({ photoId: s.photoId, galleryId: s.galleryId, baseRev: s.baseRev, kind, keys: OLD_KEYS, now: s.batchNow }),
  deletePendingAfterSwapStatement({ photoId: s.photoId, rev: s.rev }),
];

const revisions = (photoId: string) =>
  all<{ rev: string; state: string; kind: string; created_at: string }>(
    statement('SELECT rev, state, kind, created_at FROM photo_revisions WHERE photo_id = ? ORDER BY state, rev', [photoId]),
    opts(),
  );

describe('upsertPendingStatement', () => {
  it('registers once per photo; the same revision re-registers (fresh created_at), another one is refused', async () => {
    const { galleryId, ids } = await fixture();
    const id = ids[0]!;
    const [first1] = await batch<{ rev: string }>([pending(id, galleryId)], opts());
    expect(first1!.rows).toEqual([{ rev: 'newrev22' }]);

    const [again] = await batch<{ rev: string }>([pending(id, galleryId, { now: at(3) })], opts());
    expect(again!.rows).toEqual([{ rev: 'newrev22' }]);
    expect(await revisions(id)).toEqual([{ rev: 'newrev22', state: 'pending', kind: 'replace', created_at: at(3) }]);

    const [other] = await batch<{ rev: string }>([pending(id, galleryId, { rev: 'otherrv2' })], opts());
    expect(other!.rows).toEqual([]);
    const [otherKind] = await batch<{ rev: string }>([pending(id, galleryId, { kind: 'reprocess', keys: { derivatives: NEW_KEYS.derivatives, originals: [] } })], opts());
    expect(otherKind!.rows).toEqual([]);
    expect(await revisions(id)).toHaveLength(1);

    const read = await getPendingRevisions({ galleryId, photoIds: [id] }, opts());
    expect(read).toEqual([expect.objectContaining({ rev: 'newrev22', base_rev: 'abcd2345', declared: { sha256: 'x' }, keys: NEW_KEYS })]);
  });

  it('nothing for a stale base rev, another gallery, or a photo that is not ready', async () => {
    const { galleryId, ids } = await fixture(2);
    const other = await makeGallery(testDb.db, 'Other');
    await run(statement(`UPDATE photos SET status = 'deleted' WHERE id = ?`, [ids[1]!]), opts());
    const results = await batch<{ rev: string }>(
      [pending(ids[0]!, galleryId, { baseRev: 'zzzz2222' }), pending(ids[0]!, other.id), pending(ids[1]!, galleryId)],
      opts(),
    );
    expect(results.map((r) => r.rows)).toEqual([[], [], []]);
  });

  it('retirePendingStatement turns it into a retired row as of now; then a new revision may register', async () => {
    const { galleryId, ids } = await fixture();
    const id = ids[0]!;
    await batch([pending(id, galleryId)], opts());
    await batch([retirePendingStatement({ photoId: id, rev: 'newrev22', now: at(10) })], opts());
    expect(await revisions(id)).toEqual([{ rev: 'newrev22', state: 'retired', kind: 'replace', created_at: at(10) }]);
    const [next] = await batch<{ rev: string }>([pending(id, galleryId, { rev: 'otherrv2', kind: 'reprocess' })], opts());
    expect(next!.rows).toEqual([{ rev: 'otherrv2' }]);
  });

  it('refuses a declared value over 2048 characters before it reaches SQL', async () => {
    const { galleryId, ids } = await fixture();
    expect(() => pending(ids[0]!, galleryId, { declared: { meta: 'x'.repeat(2100) } })).toThrow(/2048/);
  });
});

describe('the swap chain', () => {
  it('a replace: every field at once, the old keys retired, the pending row gone, the rest kept', async () => {
    const { galleryId, ids } = await fixture();
    const id = ids[0]!;
    const [before] = await getPhotos({ galleryId, ids: [id] }, opts());
    await batch([pending(id, galleryId)], opts());
    const results = await batch(swapChain(swap(id, galleryId, { original: replaceOriginal('e'.repeat(64)) })), opts());
    expect(results.map((r) => r.changes > 0)).toEqual([true, true, true]);

    const [after] = await getPhotos({ galleryId, ids: [id] }, opts());
    expect(after).toMatchObject({
      rev: 'newrev22',
      original_rev: 'newrev22',
      content_type: 'image/png',
      sha256: 'e'.repeat(64),
      width: 5000,
      derivative_ext: 'jpg',
      processing: { id: 'profile2' },
      meta: { camera: 'edited' },
      replaced_at: at(5),
      updated_at: at(5),
    });
    expect(after).toMatchObject({ id, filename: before!.filename, sort_key: before!.sort_key, set_id: before!.set_id, taken_at: before!.taken_at, hidden: false });
    expect(await revisions(id)).toEqual([{ rev: 'abcd2345', state: 'retired', kind: 'replace', created_at: at(5) }]);
    expect((await listPhotoRevisionKeys([id], opts()))[0]!.keys).toEqual(OLD_KEYS);
  });

  it('a reprocess leaves the original, its hash and replaced_at alone', async () => {
    const { galleryId, ids } = await fixture();
    const id = ids[0]!;
    const [before] = await getPhotos({ galleryId, ids: [id] }, opts());
    await batch([pending(id, galleryId, { kind: 'reprocess' })], opts());
    await batch(swapChain(swap(id, galleryId), 'reprocess'), opts());
    const [after] = await getPhotos({ galleryId, ids: [id] }, opts());
    expect(after).toMatchObject({ rev: 'newrev22', original_rev: null, sha256: before!.sha256, content_type: 'image/jpeg', replaced_at: null, display_width: 2048 });
  });

  it('a stale base rev loses: nothing changes and nothing is retired (the live keys never are)', async () => {
    const { galleryId, ids } = await fixture();
    const id = ids[0]!;
    await batch([pending(id, galleryId)], opts());
    await batch(swapChain(swap(id, galleryId)), opts());
    // The second swap from the same base: stale.
    const results = await batch(swapChain(swap(id, galleryId, { rev: 'secondr2', batchNow: at(6) })), opts());
    expect(results.map((r) => r.changes)).toEqual([0, 0, 0]);
    expect(await revisions(id)).toEqual([{ rev: 'abcd2345', state: 'retired', kind: 'replace', created_at: at(5) }]);
    expect((await getPhotos({ galleryId, ids: [id] }, opts()))[0]!.rev).toBe('newrev22');
  });

  it('two photos replaced with one file: the second is refused (duplicate) and the batch still succeeds', async () => {
    const { galleryId, ids } = await fixture(2);
    const [a, b] = ids as [string, string];
    await batch([pending(a, galleryId), pending(b, galleryId)], opts());
    const sha = 'f'.repeat(64);
    const results = await batch(
      [...swapChain(swap(a, galleryId, { original: replaceOriginal(sha) })), ...swapChain(swap(b, galleryId, { original: replaceOriginal(sha) }))],
      opts(),
    );
    expect(results.map((r) => r.changes > 0)).toEqual([true, true, true, false, false, false]);
    const rows = await getPhotos({ galleryId, ids }, opts());
    expect(rows.find((r) => r.id === a)!.sha256).toBe(sha);
    expect(rows.find((r) => r.id === b)!.rev).toBe('abcd2345');
    expect((await revisions(b)).map((r) => r.state)).toEqual(['pending']);
  });

  it('a hidden or deleted photo: a deleted one is not swapped', async () => {
    const { galleryId, ids } = await fixture();
    const id = ids[0]!;
    await batch([pending(id, galleryId)], opts());
    await run(statement(`UPDATE photos SET status = 'deleted' WHERE id = ?`, [id]), opts());
    const results = await batch(swapChain(swap(id, galleryId)), opts());
    expect(results.map((r) => r.changes)).toEqual([0, 0, 0]);
  });
});

describe('the sweep', () => {
  it('retired rows after an hour, pending ones after a day, oldest first; nothing earlier', async () => {
    const { galleryId, ids } = await fixture(3);
    const [a, b, c] = ids as [string, string, string];
    await batch(
      [
        pending(a, galleryId, { now: at(0) }),
        retireSwappedStatement({ photoId: b, galleryId, baseRev: 'abcd2345', kind: 'reprocess', keys: OLD_KEYS, now: at(10) }),
        pending(c, galleryId, { now: at(30) }),
      ],
      opts(),
    );
    // retireSwapped is chained on changes(): run it after a write that changed something.
    expect((await revisions(b)).map((r) => r.state)).toEqual(['retired']);

    const sweptAt = async (minutes: number) => (await listSweepableRevisions({ now: new Date(at(minutes)), limit: 90 }, opts())).map((r) => r.photo_id);
    expect(await sweptAt(60)).toEqual([]);
    expect(await sweptAt(71)).toEqual([b]);
    expect(await sweptAt(24 * 60 + 1)).toEqual([b, a]);
    expect(await sweptAt(24 * 60 + 31)).toEqual([b, a, c]);
    expect(await nextRevisionSweepAt(opts())).toEqual(new Date(at(70)));
  });

  it('deletes only the rows as read: a pending row re-registered meanwhile stays', async () => {
    const { galleryId, ids } = await fixture(2);
    const [a, b] = ids as [string, string];
    await batch([pending(a, galleryId, { now: at(0) }), pending(b, galleryId, { now: at(0) })], opts());
    const rows = await listSweepableRevisions({ now: new Date(at(24 * 60 + 1)), limit: 90 }, opts());
    expect(rows).toHaveLength(2);
    await batch([pending(b, galleryId, { now: at(24 * 60) })], opts());
    const [deleted] = await batch([deleteSweptRevisionsStatement(rows)], opts());
    expect(deleted!.changes).toBe(1);
    expect(await revisions(a)).toEqual([]);
    expect(await revisions(b)).toHaveLength(1);
    expect(await nextRevisionSweepAt(opts())).toEqual(new Date(at(48 * 60)));
  });

  it('nothing to sweep: no time', async () => {
    expect(await nextRevisionSweepAt(opts())).toBeNull();
  });
});

describe('deletePhotoRevisionsStatement (a purge dependent)', () => {
  it('only while the photo is purgeable', async () => {
    const { galleryId, ids } = await fixture(2);
    const [a, b] = ids as [string, string];
    await batch([pending(a, galleryId), pending(b, galleryId)], opts());
    await run(statement(`UPDATE photos SET status = 'deleted' WHERE id = ?`, [a]), opts());
    await batch([deletePhotoRevisionsStatement([a, b])], opts());
    expect(await revisions(a)).toEqual([]);
    expect(await revisions(b)).toHaveLength(1);
    expect(photoPurgeableSql('x')).toContain('deleted');
  });

  it('the composite FK refuses a revision of another gallery’s photo', async () => {
    const { ids } = await fixture();
    const other = await makeGallery(testDb.db, 'Other');
    await expect(
      run(
        statement(`INSERT INTO photo_revisions (photo_id, rev, gallery_id, state, kind, keys, created_at) VALUES (?, 'abcd2345', ?, 'retired', 'replace', '{}', ?)`, [
          ids[0]!,
          other.id,
          T0,
        ]),
        opts(),
      ),
    ).rejects.toThrow(/FOREIGN KEY/);
  });

  it.each([
    ['a rev of the wrong shape', `'ABCD2345', 'retired', 'replace', NULL, NULL, '{}'`],
    ['an unknown state', `'abcd2345', 'done', 'replace', NULL, NULL, '{}'`],
    ['an unknown kind', `'abcd2345', 'retired', 'restore', NULL, NULL, '{}'`],
    ['a pending row without its base rev', `'abcd2345', 'pending', 'replace', NULL, '{}', '{}'`],
    ['keys that are not JSON', `'abcd2345', 'retired', 'replace', NULL, NULL, 'nope'`],
  ])('the CHECKs refuse %s', async (_name, values) => {
    const { galleryId, ids } = await fixture();
    await expect(
      run(
        statement(`INSERT INTO photo_revisions (photo_id, gallery_id, rev, state, kind, base_rev, declared, keys, created_at) VALUES (?, ?, ${values}, ?)`, [
          ids[0]!,
          galleryId,
          T0,
        ]),
        opts(),
      ),
    ).rejects.toThrow(/CHECK/);
  });

  it('the photos CHECK refuses an original_rev of the wrong shape', async () => {
    const { ids } = await fixture();
    await expect(run(statement(`UPDATE photos SET original_rev = 'short' WHERE id = ?`, [ids[0]!]), opts())).rejects.toThrow(/CHECK/);
    const row = await first<{ original_rev: string | null }>(statement('SELECT original_rev FROM photos WHERE id = ?', [ids[0]!]), opts());
    expect(row!.original_rev).toBeNull();
  });
});

describe('the query plans', () => {
  it('the sweep walks ix_photo_revisions_sweep; the pending read uses uq_photo_revisions_pending', async () => {
    const plan = async (sql: string, params: (string | number)[]) =>
      (await all<{ detail: string }>(statement(`EXPLAIN QUERY PLAN ${sql}`, params), opts())).map((r) => r.detail).join(' / ');
    expect(await plan(`SELECT photo_id FROM photo_revisions WHERE state = 'retired' AND created_at < ? ORDER BY created_at LIMIT ?`, [T0, 90])).toContain(
      'ix_photo_revisions_sweep',
    );
    expect(await plan(`SELECT rev FROM photo_revisions WHERE photo_id IN (?, ?) AND state = 'pending' AND gallery_id = ?`, ['a', 'b', 'g'])).toMatch(
      /uq_photo_revisions_pending|pk_photo_revisions|sqlite_autoindex_photo_revisions/,
    );
  });
});
