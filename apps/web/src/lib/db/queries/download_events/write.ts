import { statement, type Statement } from '@repo/db/client';

/** `gallery.purge`'s last batch (plan p09 D9.7), before the visitors: guarded by the purge condition. */
export function deleteGalleryDownloadEventsStatement(input: { galleryId: string; purgeBefore: string }): Statement {
  return statement(
    'DELETE FROM download_events WHERE gallery_id = ? AND EXISTS (SELECT 1 FROM galleries WHERE id = ? AND deleted_at IS NOT NULL AND deleted_at <= ?)',
    [input.galleryId, input.galleryId, input.purgeBefore],
  );
}
