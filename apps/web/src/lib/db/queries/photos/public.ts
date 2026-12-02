import { statement } from '@repo/db/statement';
import type { Statement } from '@repo/platform/ports';

import type { DerivativeExt } from './types';

/**
 * The public read of this table (plan p06 D6.6, D6.8): one page of a set's photos for the client
 * gallery, in the gallery's order (`sort_key`, Phase 5 D5.23), through `ix_photos_set_order (set_id,
 * sort_key)` with `hidden` and `status` filtered on the row. EDGE-SAFE (only `@repo/db/statement` and
 * type imports); imported BY PATH, never through the barrel. Guard: `edge-graph`.
 *
 * - The join on `photo_sets … AND s.gallery_id = ?` makes a set of ANOTHER gallery return nothing, so
 *   the caller answers 404 even on a cache miss.
 * - The cursor is the last `sort_key` of the previous page (unique per photo); the first page passes `''`.
 * - It selects only what a client sees: the display copy's size, the placeholder colour, `rev` and the
 *   extension (the browser builds the public URLs from them). Never an original; the filename only when
 *   the gallery shows filenames (p07 D7.8, `withFilenames`).
 * - It reads `limit` rows: pass `PUBLIC_PHOTO_PAGE + 1` to learn whether a next page exists.
 */
export const PUBLIC_PHOTO_PAGE = 500;

export type PublicPhotoRow = { id: string; w: number; h: number; color: string; rev: string; ext: DerivativeExt; sort_key: string; filename?: string | null };

/**
 * `withFilenames` (plan p07 D7.8): the gallery shows filenames (a proofing setting), so the row holds the
 * filename; otherwise the column is not selected at all (NULL), as D6.7 wants of what a client must not see.
 */
export function publicPhotosStatement(galleryId: string, setId: string, afterSortKey: string, limit = PUBLIC_PHOTO_PAGE + 1, withFilenames = false): Statement {
  const bounded = Math.min(Math.max(Math.trunc(limit), 1), PUBLIC_PHOTO_PAGE + 1);
  return statement(
    `SELECT p.id, p.display_width AS w, p.display_height AS h, p.color, p.rev, p.derivative_ext AS ext, p.sort_key,
       ${withFilenames ? 'p.filename' : 'NULL'} AS filename
     FROM photos p
     JOIN photo_sets s ON s.id = p.set_id AND s.gallery_id = ?
     WHERE p.set_id = ? AND p.sort_key > ? AND p.hidden = 0 AND p.status = 'ready'
     ORDER BY p.sort_key
     LIMIT ?`,
    [galleryId, setId, afterSortKey, bounded],
  );
}

/**
 * The protected image route's check (plan p06 D6.23): is this photo, at this `rev`, a ready photo of
 * this gallery? One row by primary key: its stored extension and whether it is hidden (a hidden photo is
 * served only with a preview token: the studio's manager shows it, a client never). By gallery id when the
 * gallery row came from the isolate cache; by slug (joined, `deleted_at IS NULL`) when it is read in the
 * same batch as the gallery.
 */
export type PublicImageRow = { ext: DerivativeExt; hidden: number };

export function publicImageStatement(galleryId: string, photoId: string, rev: string): Statement {
  return statement(`SELECT derivative_ext AS ext, hidden FROM photos WHERE id = ? AND gallery_id = ? AND rev = ? AND status = 'ready'`, [photoId, galleryId, rev]);
}

export function publicImageBySlugStatement(slug: string, photoId: string, rev: string): Statement {
  return statement(
    `SELECT p.derivative_ext AS ext, p.hidden FROM photos p JOIN galleries g ON g.id = p.gallery_id
     WHERE p.id = ? AND g.slug = ? AND g.deleted_at IS NULL AND p.rev = ? AND p.status = 'ready'`,
    [photoId, slug, rev],
  );
}

export type ProofPhotoRow = { id: string };

/**
 * The asked photos that a proof write may add (plan p07 D7.7): ready, visible, of THIS gallery. Read
 * first in the flush's batch, so a refusal (`photo`) is named from the state the writes see.
 */
export function proofPhotosStatement(galleryId: string, photoIds: readonly string[]): Statement {
  return statement(
    `SELECT id FROM photos
     WHERE id IN (SELECT value FROM json_each(?)) AND gallery_id = ? AND status = 'ready' AND hidden = 0`,
    [JSON.stringify(photoIds), galleryId],
  );
}

/**
 * The photos of a download (plan p09 D9.5): ready, visible, of THIS gallery; hidden, deleted, uploading or
 * foreign photos are simply absent (not an error). What a download needs: the set (the ZIP's folder), the
 * filename (the saved name), the original's type and size (full), `rev` and the extension (the keys).
 * Each is a SELECT that also serves as the `page` subquery of the event and counter upserts
 * (`download_events/public.ts`, `photo_downloads/public.ts`), so the batch writes exactly what it reads.
 */
export type DownloadPhotoRow = {
  id: string;
  gallery_id: string;
  set_id: string;
  filename: string;
  content_type: 'image/jpeg' | 'image/png' | 'image/webp';
  original_bytes: number;
  /** The original's key folder after a replace (plan p05 M5, D5.28); NULL = the key at upload. */
  original_rev: string | null;
  rev: string;
  ext: DerivativeExt;
  sort_key: string;
};

const DOWNLOAD_COLUMNS = 'p.id, p.gallery_id, p.set_id, p.filename, p.content_type, p.original_bytes, p.original_rev, p.rev, p.derivative_ext AS ext, p.sort_key';

/** One photo by id (`kind: 'single'`). */
export function downloadPhotoStatement(galleryId: string, photoId: string): Statement {
  return statement(
    `SELECT ${DOWNLOAD_COLUMNS} FROM photos p
     WHERE p.id = ? AND p.gallery_id = ? AND p.status = 'ready' AND p.hidden = 0`,
    [photoId, galleryId],
  );
}

/**
 * The next `limit` photos of a set after `afterSortKey` (`''` = from the start), in the gallery's order,
 * through `ix_photos_set_order`. A set of another gallery yields nothing (the join). The handler reads
 * `limit + 1` to learn whether the set goes on; the upserts embed the same page with `limit`.
 *
 * `favouritesOf` (p09 T9.6, *Download my favourites*): only the photos in THAT visitor's favourites list
 * of this gallery (`pk_favorites` by the list, found through `uq_favorite_lists_system`). The walk still
 * follows the set's order, so a page reads the set's photos until it has `limit` favourites.
 */
export function downloadPageStatement(galleryId: string, setId: string, afterSortKey: string, limit: number, favouritesOf: string | null = null): Statement {
  const favourites = favouritesOf
    ? `AND EXISTS (SELECT 1 FROM favorites f
         WHERE f.photo_id = p.id
           AND f.list_id = (SELECT l.id FROM favorite_lists l WHERE l.visitor_id = ? AND l.gallery_id = ? AND l.kind = 'favourites'))`
    : '';
  return statement(
    `SELECT ${DOWNLOAD_COLUMNS} FROM photos p
     JOIN photo_sets s ON s.id = p.set_id AND s.gallery_id = ?
     WHERE p.set_id = ? AND p.sort_key > ? AND p.hidden = 0 AND p.status = 'ready' ${favourites}
     ORDER BY p.sort_key
     LIMIT ?`,
    [galleryId, setId, afterSortKey, ...(favouritesOf ? [favouritesOf, galleryId] : []), Math.min(Math.max(Math.trunc(limit), 1), 41)],
  );
}
