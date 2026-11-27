import { statement } from '@repo/db/statement';
import type { Statement } from '@repo/platform/ports';

/**
 * The edge statements of this table (plan p07 D7.7, D7.8): the proof writes of `POST /g/<slug>/proof`
 * and the page state's memberships. EDGE-SAFE: only `@repo/db/statement` and type imports; imported BY
 * PATH, never through the barrel. Guard: `edge-graph`.
 *
 * Every write is ONE set-based statement over `json_each(?)` (one JSON parameter for up to 50 ids, so a
 * flush stays far under D1's 100 bound parameters), and carries its invariants (AGENTS.md → Data rules):
 * the list is the visitor's own in THIS gallery; an INSERT joins `photos` ready and visible in the list's
 * gallery (a hidden, deleted or foreign photo is skipped); the favourites and rejected lists change only
 * while the visitor's selection is not submitted (D7.9); a list holds at most `LIST_MAX` photos (D7.10:
 * the whole group is skipped when it could pass the cap). Inserts are `OR IGNORE` and deletes of absent
 * rows change nothing: ops set a state, so a retried flush is harmless (D7.6).
 */
export const LIST_MAX = 2000;

export type SystemListKind = 'favourites' | 'rejected';

/** The visitor's selection is not submitted (the lock of D7.9; the rejected list and retouch lock with it). */
export const UNLOCKED = `NOT EXISTS (SELECT 1 FROM favorite_lists s
  WHERE s.visitor_id = ? AND s.gallery_id = ? AND s.kind = 'favourites' AND s.submitted_at IS NOT NULL)`;

const VISIBLE_PHOTO = `p.gallery_id = l.gallery_id AND p.status = 'ready' AND p.hidden = 0`;

/**
 * `photoIds` into the visitor's favourites or rejected list. `count` = the number of ids asked (the cap
 * check adds it to the list's size, a bounded read through `pk_favorites`).
 */
export function insertSystemMembershipStatement(input: { galleryId: string; visitorId: string; kind: SystemListKind; photoIds: readonly string[] }): Statement {
  const { galleryId, visitorId, kind, photoIds } = input;
  return statement(
    `INSERT OR IGNORE INTO favorites (list_id, photo_id, gallery_id)
     SELECT l.id, p.id, p.gallery_id
     FROM favorite_lists l
     JOIN photos p ON p.id IN (SELECT value FROM json_each(?)) AND ${VISIBLE_PHOTO}
     WHERE l.visitor_id = ? AND l.gallery_id = ? AND l.kind = ?
       AND ${UNLOCKED}
       AND (SELECT count(*) FROM favorites f WHERE f.list_id = l.id) + ? <= ${LIST_MAX}`,
    [JSON.stringify(photoIds), visitorId, galleryId, kind, visitorId, galleryId, photoIds.length],
  );
}

/** `photoIds` out of the visitor's favourites or rejected list (any photo: removing is always allowed, unless locked). */
export function deleteSystemMembershipStatement(input: { galleryId: string; visitorId: string; kind: SystemListKind; photoIds: readonly string[] }): Statement {
  const { galleryId, visitorId, kind, photoIds } = input;
  return statement(
    `DELETE FROM favorites
     WHERE list_id = (SELECT l.id FROM favorite_lists l WHERE l.visitor_id = ? AND l.gallery_id = ? AND l.kind = ?)
       AND photo_id IN (SELECT value FROM json_each(?))
       AND ${UNLOCKED}`,
    [visitorId, galleryId, kind, JSON.stringify(photoIds), visitorId, galleryId],
  );
}

/** A (list, photo) pair of a named-list op. */
export type ListPair = { list: string; photo: string };

const pairsJson = (pairs: readonly ListPair[]) => JSON.stringify(pairs.map((p) => [p.list, p.photo]));

/**
 * Pairs into the visitor's NAMED lists (≤ 3 a flush, parsed). Named lists never lock (D7.17). The cap
 * counts, per list, the pairs asked for it.
 */
export function insertNamedMembershipStatement(input: { galleryId: string; visitorId: string; pairs: readonly ListPair[] }): Statement {
  const { galleryId, visitorId, pairs } = input;
  const json = pairsJson(pairs);
  return statement(
    `INSERT OR IGNORE INTO favorites (list_id, photo_id, gallery_id)
     SELECT l.id, p.id, p.gallery_id
     FROM json_each(?) j
     JOIN favorite_lists l ON l.id = json_extract(j.value, '$[0]') AND l.visitor_id = ? AND l.gallery_id = ? AND l.kind = 'named'
     JOIN photos p ON p.id = json_extract(j.value, '$[1]') AND ${VISIBLE_PHOTO}
     WHERE (SELECT count(*) FROM favorites f WHERE f.list_id = l.id)
         + (SELECT count(*) FROM json_each(?) k WHERE json_extract(k.value, '$[0]') = l.id) <= ${LIST_MAX}`,
    [json, visitorId, galleryId, json],
  );
}

export function deleteNamedMembershipStatement(input: { galleryId: string; visitorId: string; pairs: readonly ListPair[] }): Statement {
  const { galleryId, visitorId, pairs } = input;
  return statement(
    `DELETE FROM favorites
     WHERE (list_id, photo_id) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))
       AND list_id IN (SELECT l.id FROM favorite_lists l WHERE l.visitor_id = ? AND l.gallery_id = ? AND l.kind = 'named')`,
    [pairsJson(pairs), visitorId, galleryId],
  );
}

export type ProofCountRow = { kind: SystemListKind; count: number };

/** After a flush: the visible photos in the visitor's favourites and rejected lists (the bar's numbers). */
export function proofCountsStatement(galleryId: string, visitorId: string): Statement {
  return statement(
    `SELECT l.kind AS kind, count(p.id) AS count
     FROM favorite_lists l
     LEFT JOIN favorites f ON f.list_id = l.id
     LEFT JOIN photos p ON p.id = f.photo_id AND ${VISIBLE_PHOTO}
     WHERE l.visitor_id = ? AND l.gallery_id = ? AND l.kind IN ('favourites', 'rejected')
     GROUP BY l.kind`,
    [visitorId, galleryId],
  );
}

/**
 * The page state's memberships (D7.8): every list of the candidates in the slug's gallery, joined with
 * `photos` ready and visible (a hidden photo leaves the count and the review; its row stays, so showing
 * it again brings it back). Bounded by the caps (D7.10). See visitors/public.ts.
 */
export function stateMembersStatement(slug: string, candidateIds: readonly string[]): Statement {
  return statement(
    `SELECT f.list_id, f.photo_id
     FROM favorite_lists l
     JOIN galleries g ON g.id = l.gallery_id AND g.slug = ? AND g.deleted_at IS NULL
     JOIN favorites f ON f.list_id = l.id
     JOIN photos p ON p.id = f.photo_id AND ${VISIBLE_PHOTO}
     WHERE l.visitor_id IN (SELECT value FROM json_each(?))
     ORDER BY f.created_at, f.photo_id`,
    [slug, JSON.stringify(candidateIds)],
  );
}
