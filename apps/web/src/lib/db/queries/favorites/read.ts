import { all, first, statement, type Options } from '@repo/db/client';

import { idPlaceholders } from '../photos/purgeable';
import { MAX_BULK_PHOTOS } from '../photos/types';

/**
 * How many of these ≤ 90 photos are in a submitted selection (the manager's pre-check, D7.11; the
 * statement condition still decides). Through `ix_favorites_photo`.
 */
export async function countLockedPhotos(photoIds: readonly string[], opts?: Options): Promise<number> {
  const row = await first<{ n: number }>(
    statement(
      `SELECT count(DISTINCT f.photo_id) AS n FROM favorites f JOIN favorite_lists l ON l.id = f.list_id
  WHERE f.photo_id IN (${idPlaceholders('countLockedPhotos', photoIds.length, MAX_BULK_PHOTOS)}) AND l.kind = 'favourites' AND l.submitted_at IS NOT NULL`,
      [...photoIds],
    ),
    opts,
  );
  return row?.n ?? 0;
}

/**
 * The heart badges of one manager page (plan p07 D7.19): how many visitors' favourites hold each photo
 * of the set between the page's first and last sort key. Four parameters, not the page's 200 ids:
 * `ix_photos_set_order` for the page, `ix_favorites_photo` for its hearts, each list by its primary
 * key. Photos without a heart are left out.
 */
export function countPageHearts(input: { galleryId: string; setId: string; from: string; to: string }, opts?: Options): Promise<{ photo_id: string; hearts: number }[]> {
  return all<{ photo_id: string; hearts: number }>(
    statement(
      `SELECT f.photo_id, count(*) AS hearts FROM photos p
  JOIN favorites f ON f.photo_id = p.id
  JOIN favorite_lists l ON l.id = f.list_id AND l.kind = 'favourites'
  WHERE p.set_id = ? AND p.gallery_id = ? AND p.sort_key >= ? AND p.sort_key <= ?
  GROUP BY f.photo_id`,
      [input.setId, input.galleryId, input.from, input.to],
    ),
    opts,
  );
}
