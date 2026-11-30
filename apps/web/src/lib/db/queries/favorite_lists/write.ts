import { statement, type Statement } from '@repo/db/client';

/**
 * A visitor's two system lists (identify, D7.3), in the batch after `insertVisitorStatement`: they
 * read the visitor row, so a visitor the batch did not insert gets no lists (0 rows, no FK error).
 */
export function insertSystemListsStatement(input: { visitorId: string; galleryId: string; favouritesId: string; rejectedId: string; now: string }): Statement {
  const one = 'SELECT ?, gallery_id, id, ?, ?, ? FROM visitors WHERE id = ? AND gallery_id = ?';
  return statement(`INSERT INTO favorite_lists (id, gallery_id, visitor_id, kind, created_at, updated_at) ${one} UNION ALL ${one}`, [
    input.favouritesId,
    'favourites',
    input.now,
    input.now,
    input.visitorId,
    input.galleryId,
    input.rejectedId,
    'rejected',
    input.now,
    input.now,
    input.visitorId,
    input.galleryId,
  ]);
}

/** `gallery.purge`'s last batch (D7.12), after the photos' rows, before the visitors: guarded. */
export function deleteGalleryFavoriteListsStatement(input: { galleryId: string; purgeBefore: string }): Statement {
  return statement(
    'DELETE FROM favorite_lists WHERE gallery_id = ? AND EXISTS (SELECT 1 FROM galleries WHERE id = ? AND deleted_at IS NOT NULL AND deleted_at <= ?)',
    [input.galleryId, input.galleryId, input.purgeBefore],
  );
}

/** A ready, visible photo of the gallery in this favourites list (the "not empty" of a submit, D7.9). */
const HAS_VISIBLE_FAVOURITE = `EXISTS (SELECT 1 FROM favorites f JOIN photos p ON p.id = f.photo_id AND p.gallery_id = favorite_lists.gallery_id
    AND p.status = 'ready' AND p.hidden = 0 WHERE f.list_id = favorite_lists.id)`;

/**
 * Submit (plan p07 D7.9): the visitor's favourites list locks, counted, with the note. Only while it is
 * not submitted and holds at least one ready, visible photo, so `changes() > 0` says "submitted now"
 * (the `proofing.submitted` job of the same batch is conditioned on it).
 */
export function submitSelectionStatement(input: { visitorId: string; galleryId: string; note: string | null; now: string }): Statement {
  return statement(
    `UPDATE favorite_lists SET submitted_at = ?, last_submitted_at = ?, submit_count = submit_count + 1, note = ?, updated_at = ?
  WHERE visitor_id = ? AND gallery_id = ? AND kind = 'favourites' AND submitted_at IS NULL AND ${HAS_VISIBLE_FAVOURITE}`,
    [input.now, input.now, input.note, input.now, input.visitorId, input.galleryId],
  );
}

/** Reopen (*Make a change*, D7.9): unlocks a submitted selection; no email (the next submit sends one). */
export function reopenSelectionStatement(input: { visitorId: string; galleryId: string; now: string }): Statement {
  return statement(
    `UPDATE favorite_lists SET submitted_at = NULL, reopened_at = ?, updated_at = ?
  WHERE visitor_id = ? AND gallery_id = ? AND kind = 'favourites' AND submitted_at IS NOT NULL`,
    [input.now, input.now, input.visitorId, input.galleryId],
  );
}
