import { statement, type Statement } from '@repo/db/client';

import { idPlaceholders, photoPurgeableSql } from '../photos/purgeable';
import { MAX_BULK_PHOTOS } from '../photos/types';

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
