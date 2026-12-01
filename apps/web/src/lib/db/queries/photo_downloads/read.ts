import { all, statement, type Options } from '@repo/db/client';

/**
 * The single-download counts of one manager page (plan p09 D9.11, the grid's badge): bounded by the
 * page's first and last sort key, like the heart badges (`countPageHearts`).
 */
export function listPageDownloadCounts(input: { galleryId: string; setId: string; from: string; to: string }, opts?: Options): Promise<{ photo_id: string; count: number }[]> {
  return all<{ photo_id: string; count: number }>(
    statement(
      `SELECT d.photo_id, d.count FROM photos p
  JOIN photo_downloads d ON d.photo_id = p.id
  WHERE p.set_id = ? AND p.gallery_id = ? AND p.sort_key >= ? AND p.sort_key <= ? AND d.count > 0`,
      [input.setId, input.galleryId, input.from, input.to],
    ),
    opts,
  );
}
