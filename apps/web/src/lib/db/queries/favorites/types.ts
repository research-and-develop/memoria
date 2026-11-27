/** Mirrors `favorites` (plan p07): a photo in a list. The composite FKs keep list and photo in one gallery. */
export type FavoriteRow = {
  list_id: string;
  photo_id: string;
  gallery_id: string;
  created_at: string;
};

/** The photo (by the given column) is in a SUBMITTED favourites list: locked against hide and delete (D7.11). */
export function photoLockedSql(photoIdColumn: string): string {
  return `EXISTS (SELECT 1 FROM favorites f JOIN favorite_lists l ON l.id = f.list_id WHERE f.photo_id = ${photoIdColumn} AND l.kind = 'favourites' AND l.submitted_at IS NOT NULL)`;
}
