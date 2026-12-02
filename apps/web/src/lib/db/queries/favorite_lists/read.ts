import { all, first, statement, type Options } from '@repo/db/client';

import { VISITOR_LIST_LIMIT } from '../visitors/types';

import { FAVORITE_LIST_COLUMNS, type FavoriteListRow } from './types';

/** A visitor's selection as the studio's Proofing card shows it (plan p07 D7.19). */
export type VisitorSelectionRow = {
  visitor_id: string;
  submitted_at: string | null;
  last_submitted_at: string | null;
  reopened_at: string | null;
  note: string | null;
  /** The photos in it the client can see (ready, not hidden): what the review counts (D7.9, D7.13). */
  photos: number;
};

/**
 * The favourites list of each of the gallery's visitors, in `listGalleryVisitors`' order and limit
 * (newest first, ≤ 200), so the two merge by visitor id. Through `ix_visitors_gallery`, the
 * system-list unique index, then `pk_favorites` per list (≤ 2,000 a list, D7.10) and each photo by
 * its primary key. A visitor without a list (none is made without one) is left out.
 */
export function listVisitorSelections(galleryId: string, opts?: Options): Promise<VisitorSelectionRow[]> {
  return all<VisitorSelectionRow>(
    statement(
      `SELECT v.id AS visitor_id, l.submitted_at, l.last_submitted_at, l.reopened_at, l.note,
    (SELECT count(*) FROM favorites f JOIN photos p ON p.id = f.photo_id
      WHERE f.list_id = l.id AND p.status = 'ready' AND p.hidden = 0) AS photos
  FROM visitors v JOIN favorite_lists l ON l.visitor_id = v.id AND l.kind = 'favourites'
  WHERE v.gallery_id = ?
  ORDER BY v.created_at DESC, v.id DESC LIMIT ?`,
      [galleryId, VISITOR_LIST_LIMIT],
    ),
    opts,
  );
}

/** Counted up to this many: the delete card says "more than 999". */
export const SUBMITTED_COUNT_CAP = 999;

/**
 * How many of the gallery's selections are submitted (the delete card's warning, D7.19), at most
 * `SUBMITTED_COUNT_CAP` + 1: a range of `ix_favorite_lists_gallery`, no table row read.
 */
export async function countSubmittedSelections(galleryId: string, opts?: Options): Promise<number> {
  const row = await first<{ n: number }>(
    statement(
      `SELECT count(*) AS n FROM (SELECT 1 FROM favorite_lists
  WHERE gallery_id = ? AND kind = 'favourites' AND submitted_at IS NOT NULL LIMIT ?)`,
      [galleryId, SUBMITTED_COUNT_CAP + 1],
    ),
    opts,
  );
  return row?.n ?? 0;
}

/** A list with the number of its ready, visible photos (what the client and the studio count). */
export type SelectionRow = FavoriteListRow & { visible: number };

const VISIBLE_COUNT = `(SELECT count(*) FROM favorites f JOIN photos p ON p.id = f.photo_id AND p.gallery_id = l.gallery_id
    AND p.status = 'ready' AND p.hidden = 0 WHERE f.list_id = l.id) AS visible`;

const LIST_COLUMNS = FAVORITE_LIST_COLUMNS.split(', ')
  .map((c) => `l.${c}`)
  .join(', ');

/** The visitor's favourites list in this gallery (the selection, D7.9), or null. */
export function getSelection(input: { visitorId: string; galleryId: string }, opts?: Options): Promise<SelectionRow | null> {
  return first<SelectionRow>(
    statement(`SELECT ${LIST_COLUMNS}, ${VISIBLE_COUNT} FROM favorite_lists l WHERE l.visitor_id = ? AND l.gallery_id = ? AND l.kind = 'favourites'`, [
      input.visitorId,
      input.galleryId,
    ]),
    opts,
  );
}

/** A list of this gallery by id (the `proofing.submitted` email's `load`, D7.13), or null. */
export function getListInGallery(input: { id: string; galleryId: string }, opts?: Options): Promise<SelectionRow | null> {
  return first<SelectionRow>(statement(`SELECT ${LIST_COLUMNS}, ${VISIBLE_COUNT} FROM favorite_lists l WHERE l.id = ? AND l.gallery_id = ?`, [input.id, input.galleryId]), opts);
}

/** A visitor's named lists in this gallery: how many, and whether one has this name (case-insensitive). The refusal's reason. */
export async function namedListFacts(input: { visitorId: string; galleryId: string; name: string; except?: string }, opts?: Options): Promise<{ count: number; taken: boolean }> {
  const row = await first<{ count: number; taken: number }>(
    statement(
      `SELECT count(*) AS count, coalesce(max(lower(name) = lower(?) AND id <> ?), 0) AS taken
  FROM favorite_lists WHERE gallery_id = ? AND visitor_id = ? AND kind = 'named'`,
      [input.name, input.except ?? '', input.galleryId, input.visitorId],
    ),
    opts,
  );
  return { count: row?.count ?? 0, taken: row?.taken === 1 };
}
