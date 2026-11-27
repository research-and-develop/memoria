import { first, statement, type Options } from '@repo/db/client';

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
