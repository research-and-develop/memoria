import { statement } from '@repo/db/statement';
import type { Statement } from '@repo/platform/ports';

import { GUEST_NO } from '../visitors/types';

/**
 * The edge reads of this table (plan p07 D7.7, D7.8). EDGE-SAFE: only `@repo/db/statement` and type
 * imports; imported BY PATH, never through the barrel. Guard: `edge-graph`.
 */
export type ListKind = 'favourites' | 'rejected' | 'named';

export type ProofListRow = { id: string; kind: ListKind; locked: number; size: number };

/**
 * The visitor's lists a flush may touch, read FIRST in the flush's batch (one transaction): its
 * favourites and rejected lists and the named lists it names. `locked` = submitted (named lists never
 * lock); `size` = every row of the list (the cap counts rows, not visible photos), a bounded read
 * through `pk_favorites` (≤ 2,000 a list).
 */
export function proofListsStatement(galleryId: string, visitorId: string, namedListIds: readonly string[]): Statement {
  return statement(
    `SELECT l.id, l.kind, l.submitted_at IS NOT NULL AS locked,
       (SELECT count(*) FROM favorites f WHERE f.list_id = l.id) AS size
     FROM favorite_lists l
     WHERE l.visitor_id = ? AND l.gallery_id = ?
       AND (l.kind IN ('favourites', 'rejected') OR l.id IN (SELECT value FROM json_each(?)))`,
    [visitorId, galleryId, JSON.stringify(namedListIds)],
  );
}

/** The page state's lists (D7.8): the candidates' lists in the slug's gallery, oldest first. See visitors/public.ts. */
export function stateListsStatement(slug: string, candidateIds: readonly string[]): Statement {
  return statement(
    `SELECT l.id, l.visitor_id, l.kind, l.name, l.submitted_at, l.reopened_at, l.submit_count, l.note,
       l.share_token IS NOT NULL AS shared
     FROM favorite_lists l
     JOIN galleries g ON g.id = l.gallery_id AND g.slug = ? AND g.deleted_at IS NULL
     WHERE l.visitor_id IN (SELECT value FROM json_each(?))
     ORDER BY l.created_at, l.id`,
    [slug, JSON.stringify(candidateIds)],
  );
}

/**
 * A shared list (plan p07 D7.17): `/g/<slug>?list=<token>`, read in the page's FIRST batch by the slug and
 * the token (`uq_favorite_lists_share`): the list's name and whose it is (name, email, *Guest N*). Never
 * cached; a token that no longer names a list of this gallery reads nothing (the page answers 404).
 */
export type SharedListRow = { id: string; name: string; visitor_name: string | null; visitor_email: string | null; guest_no: number | null };

export function sharedListStatement(slug: string, token: string): Statement {
  return statement(
    `SELECT l.id, l.name, v.name AS visitor_name, v.email AS visitor_email, ${GUEST_NO}
     FROM favorite_lists l
     JOIN galleries g ON g.id = l.gallery_id AND g.slug = ? AND g.deleted_at IS NULL
     JOIN visitors v ON v.id = l.visitor_id AND v.gallery_id = l.gallery_id
     WHERE l.share_token = ? AND l.kind = 'named'`,
    [slug, token],
  );
}

/** The shared list's photos: ready and visible, in the gallery's order (set, then `sort_key`), ≤ 2,000 (`LIST_MAX`), through `favorites`' primary key. */
export type SharedListPhotoRow = { id: string; w: number; h: number; color: string; rev: string; ext: 'webp' | 'jpg'; sort_key: string; filename: string };

export function sharedListPhotosStatement(slug: string, token: string): Statement {
  return statement(
    `SELECT p.id, p.display_width AS w, p.display_height AS h, p.color, p.rev, p.derivative_ext AS ext, p.sort_key, p.filename
     FROM favorite_lists l
     JOIN galleries g ON g.id = l.gallery_id AND g.slug = ? AND g.deleted_at IS NULL
     JOIN favorites f ON f.list_id = l.id
     JOIN photos p ON p.id = f.photo_id AND p.gallery_id = l.gallery_id AND p.status = 'ready' AND p.hidden = 0
     JOIN photo_sets s ON s.id = p.set_id
     WHERE l.share_token = ? AND l.kind = 'named'
     ORDER BY s.position, p.sort_key
     LIMIT 2000`,
    [slug, token],
  );
}
