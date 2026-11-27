/**
 * The purges' condition for the rows that reference a photo (plan p07 D7.12): the photo is `deleted`
 * (`media.purge`), or its gallery is soft-deleted (`gallery.purge`). Correlated on the referencing
 * row's column, so it costs no parameter (a dependent delete already binds up to 90 ids). A gallery
 * restored between the purge's read and its batch keeps its photos AND their proofing rows.
 */
export function photoPurgeableSql(photoIdColumn: string): string {
  return `EXISTS (SELECT 1 FROM photos p WHERE p.id = ${photoIdColumn} AND (p.status = 'deleted' OR EXISTS (SELECT 1 FROM galleries g WHERE g.id = p.gallery_id AND g.deleted_at IS NOT NULL)))`;
}

/** `?, ?, …` for n ids, refusing 0 or more than `max` (D1: ≤ 100 parameters a statement). */
export function idPlaceholders(name: string, n: number, max: number): string {
  if (n === 0 || n > max) throw new Error(`${name}: 1–${max} ids`);
  return Array.from({ length: n }, () => '?').join(', ');
}
