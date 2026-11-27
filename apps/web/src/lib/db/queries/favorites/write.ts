import { statement, type Statement } from '@repo/db/client';

import { idPlaceholders, photoPurgeableSql } from '../photos/purgeable';
import { MAX_BULK_PHOTOS } from '../photos/types';

/**
 * The purges' dependent delete (plan p07 D7.12, `PHOTO_DEPENDENT_DELETES`): the list memberships of these ≤ 90
 * photos, only while each photo is still purgeable (deleted, or its gallery deleted).
 */
export function deletePhotoFavoritesStatement(photoIds: readonly string[]): Statement {
  return statement(
    `DELETE FROM favorites WHERE photo_id IN (${idPlaceholders('deletePhotoFavoritesStatement', photoIds.length, MAX_BULK_PHOTOS)}) AND ${photoPurgeableSql('favorites.photo_id')}`,
    [...photoIds],
  );
}
