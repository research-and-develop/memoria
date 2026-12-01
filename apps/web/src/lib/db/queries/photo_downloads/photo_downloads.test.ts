import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { all, batch, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';

import { makeGallery, makeReadyPhotos } from '@/lib/testing/galleryHarness';

import { listPageDownloadCounts } from '.';

/** The grid's download badge (plan p09 D9.11): one page's single-download counts, bounded by its sort keys. */
let testDb: TestDb;
const opts = () => ({ db: testDb.db });

beforeAll(async () => {
  testDb = await createTestDb();
});
afterEach(() => testDb.reset());
afterAll(() => testDb.dispose());

const count = (photoId: string, galleryId: string, n: number) =>
  statement('INSERT INTO photo_downloads (photo_id, gallery_id, count, last_at) VALUES (?, ?, ?, ?)', [photoId, galleryId, n, '2026-12-01T10:00:00.000Z']);

describe('listPageDownloadCounts', () => {
  it('only the photos between the page’s first and last sort key, and only counts above 0', async () => {
    const g = await makeGallery(testDb.db);
    await makeReadyPhotos(testDb.db, g.id, g.setId, 4);
    const sorted = await all<{ id: string; sort_key: string }>(statement('SELECT id, sort_key FROM photos WHERE gallery_id = ? ORDER BY sort_key', [g.id]), opts());
    const [a, b, c, d] = sorted.map((r) => r.id) as [string, string, string, string];
    await batch([count(a, g.id, 3), count(b, g.id, 0), count(c, g.id, 1), count(d, g.id, 7)], opts());
    const page = await listPageDownloadCounts({ galleryId: g.id, setId: g.setId, from: sorted[0]!.sort_key, to: sorted[2]!.sort_key }, opts());
    expect(new Map(page.map((r) => [r.photo_id, r.count]))).toEqual(new Map([[a, 3], [c, 1]]));
  });
});
