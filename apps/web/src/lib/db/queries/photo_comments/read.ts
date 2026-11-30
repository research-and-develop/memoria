import { all, first, statement, type Options } from '@repo/db/client';

import { NOTES_PER_DIGEST_CAP, PHOTO_NOTES_LIMIT, THREAD_LIMIT, type PhotoCommentRow } from './types';

const COLUMNS = 'id, gallery_id, photo_id, visitor_id, author, body, read_at, created_at';

/**
 * One visitor's thread on one photo (plan p07 D7.14): their notes and the studio's replies to them,
 * oldest first, at most 100. Through `ix_photo_comments_photo` (photo, visitor, time).
 */
export function listThread(input: { galleryId: string; photoId: string; visitorId: string }, opts?: Options): Promise<PhotoCommentRow[]> {
  return all<PhotoCommentRow>(
    statement(
      `SELECT ${COLUMNS} FROM (SELECT ${COLUMNS} FROM photo_comments WHERE photo_id = ? AND visitor_id = ? AND gallery_id = ? ORDER BY created_at DESC, id DESC LIMIT ?)
  ORDER BY created_at, id`,
      [input.photoId, input.visitorId, input.galleryId, THREAD_LIMIT],
    ),
    opts,
  );
}

/**
 * Every thread on one photo, for the studio's drawer: grouped by visitor, oldest first, at most 500
 * notes (the most recent). Through `ix_photo_comments_photo`.
 */
export function listPhotoNotes(input: { galleryId: string; photoId: string }, opts?: Options): Promise<PhotoCommentRow[]> {
  return all<PhotoCommentRow>(
    statement(
      `SELECT ${COLUMNS} FROM (SELECT ${COLUMNS} FROM photo_comments WHERE photo_id = ? AND gallery_id = ? ORDER BY created_at DESC, id DESC LIMIT ?)
  ORDER BY visitor_id, created_at, id`,
      [input.photoId, input.galleryId, PHOTO_NOTES_LIMIT],
    ),
    opts,
  );
}

/**
 * The digest's numbers (D7.13): visitor notes in [from, to) and how many people wrote them, never the
 * text. Bounded: at most `NOTES_PER_DIGEST_CAP` + 1 rows of `ix_photo_comments_gallery` are counted.
 */
export async function countGalleryNotes(input: { galleryId: string; from: string; to: string }, opts?: Options): Promise<{ notes: number; people: number }> {
  const row = await first<{ notes: number; people: number }>(
    statement(
      `SELECT count(*) AS notes, count(DISTINCT visitor_id) AS people FROM (
    SELECT visitor_id FROM photo_comments
    WHERE gallery_id = ? AND author = 'visitor' AND created_at >= ? AND created_at < ? LIMIT ?)`,
      [input.galleryId, input.from, input.to, NOTES_PER_DIGEST_CAP + 1],
    ),
    opts,
  );
  return { notes: row?.notes ?? 0, people: row?.people ?? 0 };
}

/**
 * The note badges of one manager page (D7.19): for each photo of the set between the page's first and
 * last sort key that has notes, whether any visitor note is unread. Four parameters, like the hearts.
 */
export function listPageNoteStates(
  input: { galleryId: string; setId: string; from: string; to: string },
  opts?: Options,
): Promise<{ photo_id: string; unread: number }[]> {
  return all<{ photo_id: string; unread: number }>(
    statement(
      `SELECT c.photo_id, max(CASE WHEN c.author = 'visitor' AND c.read_at IS NULL THEN 1 ELSE 0 END) AS unread
  FROM photos p JOIN photo_comments c ON c.photo_id = p.id
  WHERE p.set_id = ? AND p.gallery_id = ? AND p.sort_key >= ? AND p.sort_key <= ?
  GROUP BY c.photo_id`,
      [input.setId, input.galleryId, input.from, input.to],
    ),
    opts,
  );
}

/** Whether a visitor may leave a note on this photo: ready and visible in the gallery (why a note was refused). */
export async function photoTakesNotes(input: { galleryId: string; photoId: string }, opts?: Options): Promise<boolean> {
  const row = await first<{ ok: number }>(statement(`SELECT 1 AS ok FROM photos WHERE id = ? AND gallery_id = ? AND status = 'ready' AND hidden = 0`, [input.photoId, input.galleryId]), opts);
  return row !== null;
}
