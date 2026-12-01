import { statement, type Statement } from '@repo/db/client';

import { idPlaceholders, photoPurgeableSql } from '../photos/purgeable';
import { MAX_BULK_PHOTOS } from '../photos/types';

/**
 * The purges' dependent delete (plan p09 D9.7, `PHOTO_DEPENDENT_DELETES`): the counters of these ≤ 90
 * photos, only while each photo is still purgeable (deleted, or its gallery deleted).
 */
export function deletePhotoDownloadCountsStatement(photoIds: readonly string[]): Statement {
  return statement(
    `DELETE FROM photo_downloads WHERE photo_id IN (${idPlaceholders('deletePhotoDownloadCountsStatement', photoIds.length, MAX_BULK_PHOTOS)}) AND ${photoPurgeableSql('photo_downloads.photo_id')}`,
    [...photoIds],
  );
}
