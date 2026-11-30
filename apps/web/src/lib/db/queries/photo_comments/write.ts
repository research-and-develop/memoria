import { statement, type Statement } from '@repo/db/client';

import { idPlaceholders, photoPurgeableSql } from '../photos/purgeable';
import { MAX_BULK_PHOTOS } from '../photos/types';

import { NOTES_PER_VISITOR } from './types';

/**
 * The purges' dependent delete (plan p07 D7.12, `PHOTO_DEPENDENT_DELETES`): the notes of these ≤ 90
 * photos, only while each photo is still purgeable (deleted, or its gallery deleted).
 */
export function deletePhotoCommentsStatement(photoIds: readonly string[]): Statement {
  return statement(
    `DELETE FROM photo_comments WHERE photo_id IN (${idPlaceholders('deletePhotoCommentsStatement', photoIds.length, MAX_BULK_PHOTOS)}) AND ${photoPurgeableSql('photo_comments.photo_id')}`,
    [...photoIds],
  );
}

/**
 * A visitor's note (D7.14), only on a ready, visible photo of the gallery and while the visitor has
 * fewer than 200 notes in it (a bounded count through `ix_photo_comments_gallery`). The visitor row is
 * the composite FK's to check. 0 changes = refused; the caller reads why.
 */
export function insertVisitorNoteStatement(input: { id: string; galleryId: string; photoId: string; visitorId: string; body: string; now: string }): Statement {
  return statement(
    `INSERT INTO photo_comments (id, gallery_id, photo_id, visitor_id, author, body, created_at)
  SELECT ?, ?, ?, ?, 'visitor', ?, ?
  WHERE EXISTS (SELECT 1 FROM photos WHERE id = ? AND gallery_id = ? AND status = 'ready' AND hidden = 0)
    AND (SELECT count(*) FROM (SELECT 1 FROM photo_comments WHERE gallery_id = ? AND visitor_id = ? AND author = 'visitor' LIMIT ?)) < ?`,
    [
      input.id,
      input.galleryId,
      input.photoId,
      input.visitorId,
      input.body,
      input.now,
      input.photoId,
      input.galleryId,
      input.galleryId,
      input.visitorId,
      NOTES_PER_VISITOR,
      NOTES_PER_VISITOR,
    ],
  );
}

/**
 * The studio's reply in a visitor's thread (D7.14): only on a photo of the gallery that is not deleted,
 * to a visitor of the gallery (both checked here, so a wrong id is 0 changes, not an FK error).
 */
export function insertStudioReplyStatement(input: { id: string; galleryId: string; photoId: string; visitorId: string; body: string; now: string }): Statement {
  return statement(
    `INSERT INTO photo_comments (id, gallery_id, photo_id, visitor_id, author, body, created_at)
  SELECT ?, ?, ?, ?, 'studio', ?, ?
  WHERE EXISTS (SELECT 1 FROM photos WHERE id = ? AND gallery_id = ? AND status <> 'deleted')
    AND EXISTS (SELECT 1 FROM visitors WHERE id = ? AND gallery_id = ?)`,
    [input.id, input.galleryId, input.photoId, input.visitorId, input.body, input.now, input.photoId, input.galleryId, input.visitorId, input.galleryId],
  );
}

/** The studio deletes any note of the gallery (D7.14). */
export function deleteNoteStatement(input: { id: string; galleryId: string }): Statement {
  return statement('DELETE FROM photo_comments WHERE id = ? AND gallery_id = ?', [input.id, input.galleryId]);
}

/** Opening a photo's drawer marks its visitor notes read (D7.14), through `ix_photo_comments_unread`. */
export function markPhotoNotesReadStatement(input: { galleryId: string; photoId: string; now: string }): Statement {
  return statement(
    `UPDATE photo_comments SET read_at = ? WHERE gallery_id = ? AND photo_id = ? AND author = 'visitor' AND read_at IS NULL`,
    [input.now, input.galleryId, input.photoId],
  );
}
