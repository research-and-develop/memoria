import { all, first, statement, type Options } from '@repo/db/client';

import { VISITOR_COLUMNS, VISITOR_LIST_LIMIT, type VisitorListRow } from './types';

/** *Guest N* (D7.23): the position among this gallery's visitors with neither name nor email. Needs the visitor aliased `v`. */
export const GUEST_NO = `CASE WHEN v.name IS NULL AND v.email IS NULL THEN
  (SELECT count(*) FROM visitors w WHERE w.gallery_id = v.gallery_id AND w.name IS NULL AND w.email IS NULL
    AND (w.created_at < v.created_at OR (w.created_at = v.created_at AND w.id <= v.id)))
  END AS guest_no`;

const COLUMNS = VISITOR_COLUMNS.split(', ')
  .map((c) => `v.${c}`)
  .join(', ');

/** One visitor of this gallery (an id of another gallery reads as null), with its guest number. */
export function getVisitor(input: { id: string; galleryId: string }, opts?: Options): Promise<VisitorListRow | null> {
  return first<VisitorListRow>(statement(`SELECT ${COLUMNS}, ${GUEST_NO} FROM visitors v WHERE v.id = ? AND v.gallery_id = ?`, [input.id, input.galleryId]), opts);
}

/** The gallery's visitors, newest first, at most 200 (the Proofing card, D7.19). */
export function listGalleryVisitors(galleryId: string, opts?: Options): Promise<VisitorListRow[]> {
  return all<VisitorListRow>(
    statement(`SELECT ${COLUMNS}, ${GUEST_NO} FROM visitors v WHERE v.gallery_id = ? ORDER BY v.created_at DESC, v.id DESC LIMIT ?`, [galleryId, VISITOR_LIST_LIMIT]),
    opts,
  );
}

/** Visitors created since `since` (ISO), counted up to `cap` + 1 at most (the daily cap, D7.3). */
export async function countVisitorsSince(input: { galleryId: string; since: string; cap: number }, opts?: Options): Promise<number> {
  const row = await first<{ n: number }>(
    statement('SELECT count(*) AS n FROM (SELECT 1 FROM visitors WHERE gallery_id = ? AND created_at >= ? LIMIT ?)', [input.galleryId, input.since, input.cap + 1]),
    opts,
  );
  return row?.n ?? 0;
}

/** The visitors of one photo for the studio's drawer (plan p07 D7.14, D7.19). */
export type PhotoVisitorRow = VisitorListRow & { hearted: number };

/**
 * Who hearted this photo, wrote on it or asked for a retouch of it (the drawer): driven from the photo
 * (`ix_favorites_photo`, `ix_photo_comments_photo`, `ix_retouch_requests_photo`), each visitor by its
 * primary key, with *Guest N*. At most 200, oldest first.
 */
export function listPhotoVisitors(input: { galleryId: string; photoId: string }, opts?: Options): Promise<PhotoVisitorRow[]> {
  return all<PhotoVisitorRow>(
    statement(
      `SELECT ${COLUMNS}, ${GUEST_NO},
    EXISTS (SELECT 1 FROM favorites f JOIN favorite_lists l ON l.id = f.list_id AND l.kind = 'favourites' WHERE f.photo_id = ? AND l.visitor_id = v.id) AS hearted
  FROM visitors v
  WHERE v.gallery_id = ? AND v.id IN (
    SELECT l.visitor_id FROM favorites f JOIN favorite_lists l ON l.id = f.list_id AND l.kind = 'favourites' WHERE f.photo_id = ?
    UNION SELECT visitor_id FROM photo_comments WHERE photo_id = ?
    UNION SELECT visitor_id FROM retouch_requests WHERE photo_id = ?)
  ORDER BY v.created_at, v.id LIMIT ?`,
      [input.photoId, input.galleryId, input.photoId, input.photoId, input.photoId, VISITOR_LIST_LIMIT],
    ),
    opts,
  );
}
