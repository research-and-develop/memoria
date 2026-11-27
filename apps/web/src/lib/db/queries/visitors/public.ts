import { statement } from '@repo/db/statement';
import type { Statement } from '@repo/platform/ports';

/**
 * The edge read of this table (plan p07 D7.8): the visitor row of the page state. EDGE-SAFE: only
 * `@repo/db/statement` and type imports; imported BY PATH, never through the barrel. Guard: `edge-graph`.
 *
 * The page-state reads join the FIRST batch of a view, before the gallery id is known (it names the
 * `mp_` cookie and is in its MAC): they take the gallery's slug and the visitor ids of the request's
 * well-formed `mp_` cookies (≤ 20, one JSON parameter), and the slug join keeps every row in this
 * gallery. The handler keeps only the id whose MAC verifies (lib/proofing/state.ts).
 */
export function stateVisitorsStatement(slug: string, candidateIds: readonly string[]): Statement {
  return statement(
    `SELECT v.id, v.name, v.email
     FROM visitors v
     JOIN galleries g ON g.id = v.gallery_id AND g.slug = ? AND g.deleted_at IS NULL
     WHERE v.id IN (SELECT value FROM json_each(?))`,
    [slug, JSON.stringify(candidateIds)],
  );
}
