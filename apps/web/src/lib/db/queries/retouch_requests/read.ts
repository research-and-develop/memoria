import { all, statement, type Options } from '@repo/db/client';

/**
 * The grid's retouch mark (plan p07 D7.19): how many kinds are asked for each photo of one manager
 * page, bounded by the page's first and last sort key (like the heart badge, `countPageHearts`).
 */
export function listPageRetouchCounts(input: { galleryId: string; setId: string; from: string; to: string }, opts?: Options): Promise<{ photo_id: string; kinds: number }[]> {
  return all<{ photo_id: string; kinds: number }>(
    statement(
      `SELECT r.photo_id, count(DISTINCT r.kind) AS kinds FROM photos p
  JOIN retouch_requests r ON r.photo_id = p.id
  WHERE p.set_id = ? AND p.gallery_id = ? AND p.sort_key >= ? AND p.sort_key <= ?
  GROUP BY r.photo_id`,
      [input.setId, input.galleryId, input.from, input.to],
    ),
    opts,
  );
}

/** One photo's retouch requests for the drawer (D7.14, D7.15), oldest first, through `ix_retouch_requests_photo`. */
export function listPhotoRetouch(input: { galleryId: string; photoId: string }, opts?: Options): Promise<{ visitor_id: string; kind: string }[]> {
  return all<{ visitor_id: string; kind: string }>(
    statement('SELECT visitor_id, kind FROM retouch_requests WHERE photo_id = ? AND gallery_id = ? ORDER BY created_at, kind LIMIT 1000', [input.photoId, input.galleryId]),
    opts,
  );
}
