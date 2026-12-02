import { AppError } from '@repo/core/error';
import type { Options } from '@repo/db/client';
import type { Statement } from '@repo/platform/ports';

import { deleteGalleryDownloadEventsStatement } from '@/lib/db/queries/download_events/write';
import { deleteGalleryFavoriteListsStatement } from '@/lib/db/queries/favorite_lists/write';
import { countLockedPhotos } from '@/lib/db/queries/favorites/read';
import { photoLockedSql } from '@/lib/db/queries/favorites/types';
import { deletePhotoFavoritesStatement } from '@/lib/db/queries/favorites/write';
import { deletePhotoCommentsStatement } from '@/lib/db/queries/photo_comments/write';
import { deletePhotoDownloadCountsStatement } from '@/lib/db/queries/photo_downloads/write';
import { deletePhotoRevisionsStatement } from '@/lib/db/queries/photo_revisions/write';
import { deletePhotoRetouchRequestsStatement } from '@/lib/db/queries/retouch_requests/write';
import { deleteGalleryVisitorsStatement } from '@/lib/db/queries/visitors/write';

/**
 * The tables that reference photos and galleries (plan p05 D5.24, filled by plan p07 D7.11–D7.12).
 *
 * - `PHOTO_DEPENDENT_DELETES`: each builds the DELETE of the rows that reference these ≤ 90 photos;
 *   every purge runs them BEFORE it deletes photo rows (no FK cascades: D5.18). Each only deletes while
 *   its photo is still purgeable, so a gallery restored meanwhile keeps its proofing.
 * - `GALLERY_DEPENDENT_DELETES`: `gallery.purge`'s last batch runs them before the sets and the gallery
 *   row (lists, download events, then visitors), each guarded by the same "deleted, window passed" condition.
 * - `PHOTO_LOCK_CONDITION` + `photoChangeGuard`: a photo in a submitted selection cannot be hidden or
 *   deleted. The guard's pre-check gives the message (409); the condition in the statement decides, so
 *   a submit landing between the two still loses no photo. Move and show stay allowed (D7.11).
 *
 * Relay-safe (the purges run there): query modules and `@repo/core` only.
 */
export const PHOTO_DEPENDENT_DELETES: ((photoIds: readonly string[]) => Statement)[] = [
  deletePhotoFavoritesStatement,
  deletePhotoRetouchRequestsStatement,
  deletePhotoCommentsStatement,
  deletePhotoDownloadCountsStatement, // plan p09 D9.7
  deletePhotoRevisionsStatement, // plan p05 M5 (D5.27): the purge deleted their objects first
];

export const GALLERY_DEPENDENT_DELETES: ((input: { galleryId: string; purgeBefore: string }) => Statement)[] = [
  deleteGalleryFavoriteListsStatement,
  deleteGalleryDownloadEventsStatement, // plan p09 D9.7: before the visitors they reference
  deleteGalleryVisitorsStatement,
];

/** The `unless` of `bulkHideStatement` (hide only) and `bulkDeleteStatement` (D7.11): the photo is locked. */
export const PHOTO_LOCK_CONDITION = photoLockedSql('photos.id');

export type PhotoChange = 'move' | 'hide' | 'show' | 'delete';

/** Whether an action must not touch a photo in a submitted selection. */
export const lockedAgainst = (action: PhotoChange): boolean => action === 'hide' || action === 'delete';

export async function photoChangeGuard(photoIds: readonly string[], action: PhotoChange, opts?: Options): Promise<void> {
  if (!lockedAgainst(action) || photoIds.length === 0) return;
  const locked = await countLockedPhotos(photoIds, opts);
  if (locked === 0) return;
  const message =
    locked === 1
      ? 'One of these photos is in a submitted selection. Ask the client to reopen it first.'
      : `${locked} of these photos are in a submitted selection. Ask the client to reopen it first.`;
  throw new AppError('Photo in a submitted selection', 'PHOTO_IN_SELECTION', { status: 409, count: locked, message });
}
