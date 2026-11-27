import { statement, type Statement } from '@repo/db/client';

import { idPlaceholders, photoPurgeableSql } from '../photos/purgeable';
import { MAX_BULK_PHOTOS } from '../photos/types';

/**
 * The purges' dependent delete (plan p07 D7.12, `PHOTO_DEPENDENT_DELETES`): the retouch requests of these ≤ 90
 * photos, only while each photo is still purgeable (deleted, or its gallery deleted).
 */
export function deletePhotoRetouchRequestsStatement(photoIds: readonly string[]): Statement {
  return statement(
    `DELETE FROM retouch_requests WHERE photo_id IN (${idPlaceholders('deletePhotoRetouchRequestsStatement', photoIds.length, MAX_BULK_PHOTOS)}) AND ${photoPurgeableSql('retouch_requests.photo_id')}`,
    [...photoIds],
  );
}
