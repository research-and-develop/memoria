import { statement } from '@repo/db/statement';
import type { Statement } from '@repo/platform/ports';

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
