import { statement, type Statement } from '@repo/db/client';

import { NAMED_LISTS_MAX } from './types';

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


/**
 * A new named list (D7.17), checked in the write: the visitor's row in this gallery, fewer than 10
 * named lists, none with the same name (case-insensitive). `changes() = 0` = refused (the caller reads
 * which reason after).
 */
export function insertNamedListStatement(input: { id: string; visitorId: string; galleryId: string; name: string; now: string }): Statement {
  return statement(
    `INSERT INTO favorite_lists (id, gallery_id, visitor_id, kind, name, created_at, updated_at)
  SELECT ?, v.gallery_id, v.id, 'named', ?, ?, ? FROM visitors v
  WHERE v.id = ? AND v.gallery_id = ?
    AND (SELECT count(*) FROM favorite_lists WHERE gallery_id = v.gallery_id AND visitor_id = v.id AND kind = 'named') < ?
    AND NOT EXISTS (SELECT 1 FROM favorite_lists WHERE gallery_id = v.gallery_id AND visitor_id = v.id AND kind = 'named' AND lower(name) = lower(?))`,
    [input.id, input.name, input.now, input.now, input.visitorId, input.galleryId, NAMED_LISTS_MAX, input.name],
  );
}

/** Rename one of the visitor's own named lists; another name of theirs taken (case-insensitive) → no change. */
export function renameNamedListStatement(input: { id: string; visitorId: string; galleryId: string; name: string; now: string }): Statement {
  return statement(
    `UPDATE favorite_lists SET name = ?, updated_at = ?
  WHERE id = ? AND visitor_id = ? AND gallery_id = ? AND kind = 'named'
    AND NOT EXISTS (SELECT 1 FROM favorite_lists o WHERE o.gallery_id = favorite_lists.gallery_id AND o.visitor_id = favorite_lists.visitor_id
      AND o.kind = 'named' AND o.id <> favorite_lists.id AND lower(o.name) = lower(?))`,
    [input.name, input.now, input.id, input.visitorId, input.galleryId, input.name],
  );
}

/**
 * Delete one of the visitor's own named lists (D7.17): its photos first (the FK), then the list, in one
 * batch; both conditioned on the list being theirs, so another visitor's id deletes nothing.
 */
export function deleteNamedListStatements(input: { id: string; visitorId: string; galleryId: string }): Statement[] {
  const own = `SELECT id FROM favorite_lists WHERE id = ? AND visitor_id = ? AND gallery_id = ? AND kind = 'named'`;
  return [
    statement(`DELETE FROM favorites WHERE list_id IN (${own})`, [input.id, input.visitorId, input.galleryId]),
    statement(`DELETE FROM favorite_lists WHERE id IN (${own})`, [input.id, input.visitorId, input.galleryId]),
  ];
}

/**
 * *Share list* (plan p07 D7.17): sets the 128-bit token on one of THIS visitor's named lists, or keeps
 * the one it has (sharing twice gives the same link). `RETURNING` the token; no row = not theirs.
 */
export function shareListStatement(input: { id: string; visitorId: string; galleryId: string; token: string; now: string }): Statement {
  return statement(
    `UPDATE favorite_lists SET share_token = coalesce(share_token, ?), updated_at = ?
     WHERE id = ? AND visitor_id = ? AND gallery_id = ? AND kind = 'named'
     RETURNING share_token`,
    [input.token, input.now, input.id, input.visitorId, input.galleryId],
  );
}

/** *Stop sharing*: the token is gone, so every link to the list answers 404 at once. */
export function stopSharingListStatement(input: { id: string; visitorId: string; galleryId: string; now: string }): Statement {
  return statement(
    `UPDATE favorite_lists SET share_token = NULL, updated_at = ?
     WHERE id = ? AND visitor_id = ? AND gallery_id = ? AND kind = 'named'`,
    [input.now, input.id, input.visitorId, input.galleryId],
  );
}
