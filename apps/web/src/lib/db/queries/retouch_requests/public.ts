import { statement } from '@repo/db/statement';
import type { Statement } from '@repo/platform/ports';

import { UNLOCKED } from '../favorites/public';

/**
 * The edge writes of this table (plan p07 D7.15, D7.7): retouch chips through the proof ops. EDGE-SAFE:
 * only `@repo/db/statement`, a sibling `public.ts` and type imports; imported BY PATH. Guard: `edge-graph`.
 *
 * One statement per direction over `json_each(?)` of `[photo, kind]` pairs. Requests lock with the
 * submitted selection (D7.15); an INSERT joins `photos` ready and visible in THIS gallery; kinds are
 * checked against the registry by the parser (the column checks only the shape).
 */
export type RetouchPair = { photo: string; kind: string };

const pairsJson = (pairs: readonly RetouchPair[]) => JSON.stringify(pairs.map((p) => [p.photo, p.kind]));

export function insertRetouchStatement(input: { galleryId: string; visitorId: string; pairs: readonly RetouchPair[] }): Statement {
  const { galleryId, visitorId, pairs } = input;
  return statement(
    `INSERT OR IGNORE INTO retouch_requests (visitor_id, photo_id, kind, gallery_id)
     SELECT v.id, p.id, json_extract(j.value, '$[1]'), p.gallery_id
     FROM json_each(?) j
     JOIN visitors v ON v.id = ? AND v.gallery_id = ?
     JOIN photos p ON p.id = json_extract(j.value, '$[0]') AND p.gallery_id = v.gallery_id AND p.status = 'ready' AND p.hidden = 0
     WHERE ${UNLOCKED}`,
    [pairsJson(pairs), visitorId, galleryId, visitorId, galleryId],
  );
}

export function deleteRetouchStatement(input: { galleryId: string; visitorId: string; pairs: readonly RetouchPair[] }): Statement {
  const { galleryId, visitorId, pairs } = input;
  return statement(
    `DELETE FROM retouch_requests
     WHERE visitor_id = ? AND gallery_id = ?
       AND (photo_id, kind) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))
       AND ${UNLOCKED}`,
    [visitorId, galleryId, pairsJson(pairs), visitorId, galleryId],
  );
}

/** The page state's retouch requests (D7.8), ready and visible photos only. See visitors/public.ts. */
export function stateRetouchStatement(slug: string, candidateIds: readonly string[]): Statement {
  return statement(
    `SELECT r.visitor_id, r.photo_id, r.kind
     FROM retouch_requests r
     JOIN galleries g ON g.id = r.gallery_id AND g.slug = ? AND g.deleted_at IS NULL
     JOIN photos p ON p.id = r.photo_id AND p.gallery_id = r.gallery_id AND p.status = 'ready' AND p.hidden = 0
     WHERE r.visitor_id IN (SELECT value FROM json_each(?))`,
    [slug, JSON.stringify(candidateIds)],
  );
}
