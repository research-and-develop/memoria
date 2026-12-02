import { all, allRows, first, statement, type Options } from '@repo/db/client';

import { MAX_BULK_PHOTOS, MAX_PHOTO_PAGE, PHOTO_COLUMNS, toPhotoRow, type DerivativeExt, type KnownPhoto, type PhotoDbRow, type PhotoRow, type PurgeablePhoto } from './types';

const ids = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/**
 * A manager page of one set (D5.14): ready and uploading photos, hidden included, in `sort_key`
 * order through ix_photos_set_order. `after` = the last `sort_key` of the previous page (the route
 * decodes the cursor). A set of another gallery returns nothing. `limit` is clamped to 1–200.
 * `hiddenOnly` (T5.13's *Hidden* filter): the same index walk, the hidden ones kept; it may read up to
 * the set's size for one page (admin only, no count).
 */
export function listSetPhotos(
  input: { galleryId: string; setId: string; after?: string | null; limit?: number; hiddenOnly?: boolean },
  opts?: Options,
): Promise<PhotoRow[]> {
  const limit = Math.max(1, Math.min(input.limit ?? MAX_PHOTO_PAGE, MAX_PHOTO_PAGE));
  const after = input.after ? ' AND sort_key > ?' : '';
  return allRows<PhotoDbRow, PhotoRow>(
    statement(
      `SELECT ${PHOTO_COLUMNS} FROM photos
  WHERE set_id = ?${after} AND gallery_id = ? AND status IN ('uploading', 'ready')${input.hiddenOnly ? ' AND hidden = 1' : ''}
  ORDER BY sort_key LIMIT ?`,
      [input.setId, ...(input.after ? [input.after] : []), input.galleryId, limit],
    ),
    toPhotoRow,
    opts,
  );
}

/**
 * The last photo the manager lists in a set, the moving ones aside (T5.13's *To end* when later pages
 * are not loaded): ix_photos_set_order walked backwards, so it reads at most the moved photos plus one.
 */
export function lastListedPhoto(input: { galleryId: string; setId: string; exclude: readonly string[] }, opts?: Options): Promise<{ id: string; sort_key: string } | null> {
  return first<{ id: string; sort_key: string }>(
    statement(
      `SELECT id, sort_key FROM photos
  WHERE set_id = ? AND gallery_id = ? AND status IN ('uploading', 'ready') AND id NOT IN (SELECT value FROM json_each(?))
  ORDER BY sort_key DESC LIMIT 1`,
      [input.setId, input.galleryId, JSON.stringify(input.exclude)],
    ),
    opts,
  );
}

/** Photos of this gallery by id (the complete request's `head()` checks; ≤ 90 ids). */
export function getPhotos(input: { galleryId: string; ids: readonly string[] }, opts?: Options): Promise<PhotoRow[]> {
  if (input.ids.length === 0) return Promise.resolve([]);
  if (input.ids.length > MAX_BULK_PHOTOS) throw new Error(`getPhotos: at most ${MAX_BULK_PHOTOS} ids`);
  return allRows<PhotoDbRow, PhotoRow>(
    statement(`SELECT ${PHOTO_COLUMNS} FROM photos WHERE gallery_id = ? AND id IN (${ids(input.ids.length)})`, [input.galleryId, ...input.ids]),
    toPhotoRow,
    opts,
  );
}

/** The rows that already hold some of these hashes (the conflicts of a register batch, D5.9). */
export function findPhotosByHash(input: { galleryId: string; hashes: readonly string[] }, opts?: Options): Promise<KnownPhoto[]> {
  if (input.hashes.length === 0) return Promise.resolve([]);
  if (input.hashes.length > MAX_BULK_PHOTOS) throw new Error(`findPhotosByHash: at most ${MAX_BULK_PHOTOS} hashes`);
  return all<KnownPhoto>(
    statement(`SELECT id, sha256, status, rev, derivative_ext FROM photos WHERE gallery_id = ? AND sha256 IN (${ids(input.hashes.length)})`, [
      input.galleryId,
      ...input.hashes,
    ]),
    opts,
  );
}

/**
 * Deleted photos waiting for their objects to go (D5.17), oldest first, through ix_photos_purge (the
 * WHERE repeats its predicate). Optionally one gallery's. `limit` ≤ 90.
 */
export function listPurgeablePhotos(input: { galleryId?: string; limit: number }, opts?: Options): Promise<PurgeablePhoto[]> {
  const limit = Math.max(1, Math.min(input.limit, MAX_BULK_PHOTOS));
  const gallery = input.galleryId ? ' AND gallery_id = ?' : '';
  return all<PurgeablePhoto>(
    statement(
      `SELECT id, gallery_id, content_type, rev, derivative_ext, original_rev FROM photos
  WHERE status IN ('uploading', 'deleted') AND status = 'deleted'${gallery}
  ORDER BY updated_at LIMIT ?`,
      [...(input.galleryId ? [input.galleryId] : []), limit],
    ),
    opts,
  );
}

/** The cover photos of a page of galleries (≤ 50 ids, by primary key): what a card's thumbnail needs. */
export function getCoverPhotos(photoIds: readonly string[], opts?: Options): Promise<Pick<PhotoRow, 'id' | 'gallery_id' | 'rev' | 'derivative_ext'>[]> {
  if (photoIds.length === 0) return Promise.resolve([]);
  if (photoIds.length > MAX_BULK_PHOTOS) throw new Error(`getCoverPhotos: at most ${MAX_BULK_PHOTOS} ids`);
  return all(
    statement(`SELECT id, gallery_id, rev, derivative_ext FROM photos WHERE id IN (${ids(photoIds.length)}) AND status = 'ready'`, [...photoIds]),
    opts,
  );
}

/**
 * `gallery.purge`'s page (D5.17): ≤ `limit` (≤ 90) photos of a gallery, any status, through
 * uq_photos_gallery_sha256 (its first column is `gallery_id`).
 */
export function listGalleryPhotosForPurge(input: { galleryId: string; limit: number }, opts?: Options): Promise<PurgeablePhoto[]> {
  const limit = Math.max(1, Math.min(input.limit, MAX_BULK_PHOTOS));
  return all<PurgeablePhoto>(
    statement('SELECT id, gallery_id, content_type, rev, derivative_ext, original_rev FROM photos WHERE gallery_id = ? LIMIT ?', [input.galleryId, limit]),
    opts,
  );
}

/** At most this many photos are read to match a drop of edits (plan p05 T5.12): far above a real shoot. */
export const MAX_MATCH_PHOTOS = 10_000;

/**
 * A gallery's ready photos for matching edits (plan p05 T5.12): what the match and the dialog show
 * (filename, set, a thumbnail's rev). One pass, through uq_photos_gallery_sha256's first column, at
 * most `MAX_MATCH_PHOTOS` rows (admin only).
 */
export function listMatchablePhotos(
  galleryId: string,
  opts?: Options,
): Promise<{ id: string; filename: string; set_id: string; rev: string; derivative_ext: DerivativeExt }[]> {
  return all(
    statement(`SELECT id, filename, set_id, rev, derivative_ext FROM photos WHERE gallery_id = ? AND status = 'ready' LIMIT ?`, [galleryId, MAX_MATCH_PHOTOS]),
    opts,
  );
}

/**
 * The ready photos made with another profile than `profileId` (plan p05 M5, D5.30: *Reprocess*), in
 * `sort_key` order: one string comparison per row in one pass over the gallery's photos, at most
 * `MAX_MATCH_PHOTOS`. A gallery without a profile id (made before M5) has none stale.
 */
export async function listStalePhotoIds(input: { galleryId: string; profileId: string | null }, opts?: Options): Promise<string[]> {
  if (input.profileId === null) return [];
  const rows = await all<{ id: string }>(
    statement(
      `SELECT id FROM photos WHERE gallery_id = ? AND status = 'ready' AND json_extract(processing, '$.id') IS NOT ? ORDER BY set_id, sort_key LIMIT ?`,
      [input.galleryId, input.profileId, MAX_MATCH_PHOTOS],
    ),
    opts,
  );
  return rows.map((r) => r.id);
}

/** The cap of `countUnfinishedUploads`: the banner says "1000+" past it. */
export const MAX_UNFINISHED_COUNT = 1000;

/**
 * How many uploads of this gallery never finished (`uploading` rows: the manager's resume banner),
 * through ix_photos_purge (the WHERE repeats its predicate), counted up to `MAX_UNFINISHED_COUNT`.
 */
export async function countUnfinishedUploads(galleryId: string, opts?: Options): Promise<number> {
  const row = await first<{ n: number }>(
    statement(
      `SELECT count(*) AS n FROM (SELECT 1 FROM photos
  WHERE status IN ('uploading', 'deleted') AND status = 'uploading' AND gallery_id = ? LIMIT ?)`,
      [galleryId, MAX_UNFINISHED_COUNT],
    ),
    opts,
  );
  return row?.n ?? 0;
}

/** At most this many capture times are read for an auto-split suggestion (one drop into a fresh set). */
export const MAX_SPLIT_PHOTOS = 5000;

/**
 * A set's photos for an auto-split suggestion (plan p05 T5.11): every `taken_key` of its ready photos
 * (`~` = no capture time), and how many photos it holds that are not deleted (the split's guard, with
 * the highest key). Bounded: `ix_photos_set_order`, at most 5000 rows.
 */
export async function setCaptureTimes(input: { galleryId: string; setId: string }, opts?: Options): Promise<{ keys: string[]; count: number; maxTakenKey: string }> {
  const rows = await all<{ taken_key: string; status: string }>(
    statement(`SELECT taken_key, status FROM photos WHERE set_id = ? AND gallery_id = ? AND status != 'deleted' LIMIT ?`, [input.setId, input.galleryId, MAX_SPLIT_PHOTOS + 1]),
    opts,
  );
  const keys = rows.filter((r) => r.status === 'ready').map((r) => r.taken_key).sort();
  return { keys, count: rows.length, maxTakenKey: rows.reduce((max, r) => (r.taken_key > max ? r.taken_key : max), '') };
}
