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
