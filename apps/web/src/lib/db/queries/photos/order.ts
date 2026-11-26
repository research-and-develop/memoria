import { statement, type SqlValue, type Statement } from '@repo/db/client';

import { MAX_BULK_PHOTOS } from './types';

/**
 * Custom order's writes (plan p05 T5.13, Open question 16b): a drop moves ≤ 90 ready photos of one set
 * to sit together between two neighbours (null: the start or the end of the set). Pure builders; the
 * keys come from `lib/galleries/orderKeys.ts`.
 *
 * **The guard** (`adjacent`): the neighbours are still in the set, and no photo the manager lists
 * (ready or uploading), other than the moved ones, sits between them. A drop computed from a stale
 * screen writes nothing (`changes` 0 → 409 `ORDER_STALE`). Every id goes in through ONE JSON
 * parameter (`json_each`), so 90 photos stay far below D1's 100 bound parameters.
 */

export type Drop = {
  galleryId: string;
  setId: string;
  /** The moved photos, in their new order (1–90 UUIDs, checked by the caller's parser). */
  ids: readonly string[];
  /** The photo they follow / precede, null at the start / end of the set. */
  after: string | null;
  before: string | null;
  batchNow: string;
};

function checkDrop(drop: Drop): void {
  if (drop.ids.length === 0 || drop.ids.length > MAX_BULK_PHOTOS) throw new Error(`drop: 1–${MAX_BULK_PHOTOS} ids`);
}

const LISTED = `status IN ('ready', 'uploading')`;

/** The guard, as SQL over the keys as they are when it runs. */
function adjacent(drop: Drop): { sql: string; params: SqlValue[] } {
  const sql: string[] = [];
  const params: SqlValue[] = [];
  for (const neighbour of [drop.after, drop.before]) {
    if (neighbour === null) continue;
    sql.push(`EXISTS (SELECT 1 FROM photos WHERE id = ? AND set_id = ? AND ${LISTED})`);
    params.push(neighbour, drop.setId);
  }
  if (drop.after !== null && drop.before !== null) {
    // In this order: two swapped neighbours have nothing between them, yet are not a gap.
    sql.push('(SELECT sort_key FROM photos WHERE id = ?) < (SELECT sort_key FROM photos WHERE id = ?)');
    params.push(drop.after, drop.before);
  }
  sql.push(`NOT EXISTS (SELECT 1 FROM photos x WHERE x.set_id = ? AND x.${LISTED}
      ${drop.after === null ? '' : 'AND x.sort_key > (SELECT sort_key FROM photos WHERE id = ?)'}
      ${drop.before === null ? '' : 'AND x.sort_key < (SELECT sort_key FROM photos WHERE id = ?)'}
      AND x.id NOT IN (SELECT value FROM json_each(?)))`);
  params.push(drop.setId, ...(drop.after === null ? [] : [drop.after]), ...(drop.before === null ? [] : [drop.before]), JSON.stringify(drop.ids));
  return { sql: sql.join(' AND '), params };
}

/**
 * The usual drop: only the moved photos' keys change, to `keys` (one per id, between the neighbours'
 * keys as read). Besides the guard, both neighbours must still hold the keys the new ones were made
 * between (`afterKey` / `beforeKey`).
 */
export function placePhotosStatement(drop: Drop & { keys: readonly string[]; afterKey: string | null; beforeKey: string | null }): Statement {
  checkDrop(drop);
  if (drop.keys.length !== drop.ids.length) throw new Error('drop: one key per id');
  const guard = adjacent(drop);
  const pinned: string[] = [];
  const pinnedParams: SqlValue[] = [];
  if (drop.after !== null) {
    pinned.push('(SELECT sort_key FROM photos WHERE id = ?) = ?');
    pinnedParams.push(drop.after, drop.afterKey);
  }
  if (drop.before !== null) {
    pinned.push('(SELECT sort_key FROM photos WHERE id = ?) = ?');
    pinnedParams.push(drop.before, drop.beforeKey);
  }
  return statement(
    `UPDATE photos SET sort_key = m.value, updated_at = ?
  FROM json_each(?) AS m
  WHERE photos.id = m.key AND photos.gallery_id = ? AND photos.set_id = ? AND photos.status = 'ready'
    AND ${[...pinned, guard.sql].join(' AND ')}`,
    [drop.batchNow, JSON.stringify(Object.fromEntries(drop.ids.map((id, i) => [id, drop.keys[i]!]))), drop.galleryId, drop.setId, ...pinnedParams, ...guard.params],
  );
}

/**
 * The drop when no short key fits between the neighbours (or the gallery is switching to Custom): the
 * whole set renumbered `c|<place>|<id>` with the moved photos placed right after `after`, in their
 * order. The places and the guard are computed in the FROM subquery, over the keys as they were before
 * this statement, so the rows it rewrites cannot change its answer midway. `updated_at` moves on ready
 * photos only (an `uploading` row's age is its purge clock).
 */
export function renumberWithDropStatement(drop: Drop): Statement {
  checkDrop(drop);
  const guard = adjacent(drop);
  return statement(
    `UPDATE photos SET sort_key = 'c|' || printf('%06d', r.place) || '|' || photos.id,
    updated_at = CASE WHEN photos.status = 'ready' THEN ? ELSE photos.updated_at END
  FROM (SELECT p.id, row_number() OVER (
      ORDER BY CASE WHEN m.value IS NULL THEN p.sort_key ELSE COALESCE((SELECT sort_key FROM photos WHERE id = ?), '') END,
        m.value IS NOT NULL, m.key
    ) AS place
    FROM photos p LEFT JOIN json_each(?) AS m ON m.value = p.id AND p.status = 'ready'
    WHERE p.set_id = ? AND p.gallery_id = ? AND ${guard.sql}) AS r
  WHERE photos.id = r.id`,
    [drop.batchNow, drop.after, JSON.stringify(drop.ids), drop.setId, drop.galleryId, ...guard.params],
  );
}
