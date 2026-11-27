import { logger } from '@repo/logger';
import type { Statement } from '@repo/platform/ports';

import { proofListsStatement, type ProofListRow } from '../../db/queries/favorite_lists/public';
import {
  LIST_MAX,
  deleteNamedMembershipStatement,
  deleteSystemMembershipStatement,
  insertNamedMembershipStatement,
  insertSystemMembershipStatement,
  proofCountsStatement,
  type ProofCountRow,
} from '../../db/queries/favorites/public';
import { galleryBySlugStatement, toPublicGalleryRow, type PublicGalleryDbRow } from '../../db/queries/galleries/public';
import { proofPhotosStatement, type ProofPhotoRow } from '../../db/queries/photos/public';
import { hitRateLimitStatement } from '../../db/queries/rate_limits/public';
import { deleteRetouchStatement, insertRetouchStatement } from '../../db/queries/retouch_requests/public';
import { parseGallerySettings, proofingOn, type Proofing } from '../../galleries/gallerySettings';
import { visitorRule, visitorWindowStart } from '../../proofing/limits';
import { isSameOrigin, readCookie } from '../../security/request';
import { accessCookieName, proofCookieName, verifyAccessCookie, verifyProofCookie } from './access';
import type { EdgeGalleryDeps } from './deps';
import { galleryHeaders } from './headers';
import { PROOF_MAX_BYTES, groupProofOps, parseProofOps, type PhotoItem, type ProofGroups } from './proofOps';

/**
 * `POST /g/<slug>/proof` (plan p07 D7.5–D7.7), answered by `worker.ts`: the hearts (and verdicts, list
 * membership and retouch chips) batched by the browser. In this order, NOTHING written until every check
 * has passed:
 *
 * same-origin (403) → an `mp_` cookie at all (401 `NOT_IDENTIFIED`, no D1) → the gallery by slug:
 * published, proofing on (else 404) → the `mp_` MAC for THIS gallery (401; the MAC binds the full gallery
 * id, so the gallery is read first) → a password gallery's `mg_` (401 `GALLERY_LOCKED`) → the body
 * (≤ 8 KB, read with a bound) and its ops (400, nothing written) → the per-visitor rate limit (counted,
 * 429) → ONE batch of ≤ 11 set-based statements (S7.1).
 *
 * The batch reads the visitor's lists and the asked photos FIRST (one transaction), then writes, then
 * reads the counts. Every write carries its own invariants in SQL (favorites/public.ts); the refusals
 * are named from the first reads with the same predicates, so they say exactly what was skipped.
 * Logs never carry a slug, an id or a name.
 */
export type ProofRoute = { slug: string };
export type RefusalReason = 'locked' | 'photo' | 'cap' | 'off';
export type Refusal = { i: number; reason: RefusalReason };
export type ProofResult = { applied: number; refused: Refusal[]; counts: { favourites: number; rejected: number } };

/** At most this many statements in a flush's batch (S7.1; D1's free plan allows 50 queries per invocation). */
export const PROOF_MAX_STATEMENTS = 12;

const EMPTY: ProofGroups = { heartOn: [], heartOff: [], approve: [], reject: [], clear: [], listOn: [], listOff: [], retouchOn: [], retouchOff: [], superseded: [] };

/** Ops the gallery's settings do not offer → `off` (hearts need favourites mode, verdicts approval mode, chips `retouch`). */
export function gateGroups(groups: ProofGroups, proofing: Pick<Proofing, 'mode' | 'retouch'>): { groups: ProofGroups; refused: Refusal[] } {
  const refused: Refusal[] = [];
  const drop = <T extends { i: number }>(items: T[], off: boolean): T[] => {
    if (!off) return items;
    for (const item of items) refused.push({ i: item.i, reason: 'off' });
    return [];
  };
  const hearts = proofing.mode !== 'favourites';
  const verdicts = proofing.mode !== 'approval';
  return {
    groups: {
      ...groups,
      heartOn: drop(groups.heartOn, hearts),
      heartOff: drop(groups.heartOff, hearts),
      approve: drop(groups.approve, verdicts),
      reject: drop(groups.reject, verdicts),
      clear: drop(groups.clear, verdicts),
      retouchOn: drop(groups.retouchOn, !proofing.retouch),
      retouchOff: drop(groups.retouchOff, !proofing.retouch),
    },
    refused,
  };
}

const ids = (...lists: PhotoItem[][]) => lists.flat().map((item) => item.photo);

/**
 * The flush's statements and how to read their results. Layout: [0] the asked photos, [1] the lists,
 * then the writes (skipping empty groups), last the counts. Pure: the S7.1 test asserts ≤ 12 statements
 * and ≤ 100 parameters each for any 50 ops.
 */
export function flushPlan(input: { galleryId: string; visitorId: string; groups: ProofGroups }): {
  statements: Statement[];
  decide: (photos: ProofPhotoRow[], lists: ProofListRow[]) => Refusal[];
} {
  const { galleryId, visitorId } = input;
  const g = { ...EMPTY, ...input.groups };
  const base = { galleryId, visitorId };
  const favouritesIn = [...g.heartOn, ...g.approve];
  const favouritesOut = [...g.heartOff, ...g.reject, ...g.clear];
  const rejectedOut = [...g.approve, ...g.clear];
  const named = [...new Set([...g.listOn, ...g.listOff].map((item) => item.list))];

  const writes: Statement[] = [];
  if (favouritesIn.length) writes.push(insertSystemMembershipStatement({ ...base, kind: 'favourites', photoIds: ids(favouritesIn) }));
  if (g.reject.length) writes.push(insertSystemMembershipStatement({ ...base, kind: 'rejected', photoIds: ids(g.reject) }));
  if (favouritesOut.length) writes.push(deleteSystemMembershipStatement({ ...base, kind: 'favourites', photoIds: ids(favouritesOut) }));
  if (rejectedOut.length) writes.push(deleteSystemMembershipStatement({ ...base, kind: 'rejected', photoIds: ids(rejectedOut) }));
  if (g.listOn.length) writes.push(insertNamedMembershipStatement({ ...base, pairs: g.listOn }));
  if (g.listOff.length) writes.push(deleteNamedMembershipStatement({ ...base, pairs: g.listOff }));
  if (g.retouchOn.length) writes.push(insertRetouchStatement({ ...base, pairs: g.retouchOn }));
  if (g.retouchOff.length) writes.push(deleteRetouchStatement({ ...base, pairs: g.retouchOff }));

  const asked = [...new Set(ids(favouritesIn, g.reject, g.listOn, g.retouchOn))];
  const statements = [proofPhotosStatement(galleryId, asked), proofListsStatement(galleryId, visitorId, named), ...writes, proofCountsStatement(galleryId, visitorId)];

  const decide = (photos: ProofPhotoRow[], lists: ProofListRow[]): Refusal[] => {
    const visible = new Set(photos.map((p) => p.id));
    const favourites = lists.find((l) => l.kind === 'favourites');
    const rejected = lists.find((l) => l.kind === 'rejected');
    const namedLists = new Map(lists.filter((l) => l.kind === 'named').map((l) => [l.id, l]));
    const locked = favourites?.locked === 1;
    const refused: Refusal[] = [];
    const refuse = (i: number, reason: RefusalReason) => refused.push({ i, reason });

    // An insert: the same predicates as its statement (the list, the lock, the photo, the cap per group).
    const insertInto = (items: PhotoItem[], list: ProofListRow | undefined, lockable: boolean) => {
      const capped = list !== undefined && list.size + items.length > LIST_MAX;
      for (const item of items) {
        if (!list) refuse(item.i, 'off');
        else if (lockable && locked) refuse(item.i, 'locked');
        else if (!visible.has(item.photo)) refuse(item.i, 'photo');
        else if (capped) refuse(item.i, 'cap');
      }
    };
    // A delete: only the list and the lock can stop it.
    const deleteFrom = (items: PhotoItem[], present: boolean, lockable: boolean) => {
      for (const item of items) {
        if (!present) refuse(item.i, 'off');
        else if (lockable && locked) refuse(item.i, 'locked');
      }
    };

    insertInto(favouritesIn, favourites, true);
    insertInto(g.reject, rejected, true);
    // Identify creates both system lists in one batch: the favourites list stands for both.
    deleteFrom([...g.heartOff, ...g.clear], favourites !== undefined, true);
    const perList = new Map<string, number>();
    for (const item of g.listOn) perList.set(item.list, (perList.get(item.list) ?? 0) + 1);
    for (const item of g.listOn) {
      const list = namedLists.get(item.list);
      if (!list) refuse(item.i, 'off');
      else if (!visible.has(item.photo)) refuse(item.i, 'photo');
      else if (list.size + (perList.get(item.list) ?? 0) > LIST_MAX) refuse(item.i, 'cap');
    }
    for (const item of g.listOff) if (!namedLists.has(item.list)) refuse(item.i, 'off');
    insertInto(g.retouchOn, favourites, true);
    deleteFrom(g.retouchOff, favourites !== undefined, true);
    return refused;
  };
  return { statements, decide };
}

class Unavailable extends Error {}

function json(status: number, body: unknown, deps: EdgeGalleryDeps, extra: Record<string, string> = {}): Response {
  const headers = galleryHeaders({ mediaBaseUrl: deps.config.mediaBaseUrl, kind: 'data' });
  headers.set('Cache-Control', 'private, no-store');
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Response(JSON.stringify(body), { status, headers });
}

const error = (status: number, errorCode: string, message: string, deps: EdgeGalleryDeps, extra?: Record<string, string>) =>
  json(status, { error: message, errorCode, details: { message } }, deps, extra);

/** Any cookie named `mp_…` with a `v1.` value: the cheap test before D1 (its MAC is checked once the gallery is known). */
function hasProofCookie(headers: Headers): boolean {
  return (headers.get('cookie') ?? '').split(';').some((part) => /^\s*mp_[0-9a-f]{12}=v1\./.test(part));
}

/** The body as text, at most `PROOF_MAX_BYTES` (+1 to tell "too big"): never buffered beyond it. */
async function boundedText(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > PROOF_MAX_BYTES) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > PROOF_MAX_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function handleProofRequest(request: Request, route: ProofRoute, deps: EdgeGalleryDeps): Promise<Response> {
  try {
    if (!isSameOrigin(request)) return error(403, 'FORBIDDEN', 'This request is not allowed.', deps);
    const keys = deps.config.keys;
    if (!keys) {
      logger.error({ event: 'gallery_key_missing' });
      return error(503, 'GALLERY_UNAVAILABLE', 'The gallery is not available right now.', deps);
    }
    const notIdentified = () => error(401, 'NOT_IDENTIFIED', 'Tell us who you are first.', deps);
    if (!hasProofCookie(request.headers)) return notIdentified();

    let dbRow: PublicGalleryDbRow | null;
    try {
      dbRow = await deps.db.first<PublicGalleryDbRow>(galleryBySlugStatement(route.slug));
    } catch {
      throw new Unavailable();
    }
    const notFound = () => error(404, 'NOT_FOUND', 'This gallery does not exist.', deps);
    if (!dbRow) return notFound();
    const gallery = toPublicGalleryRow(dbRow);
    if (gallery.status !== 'published') return notFound();
    const settings = parseGallerySettings(gallery.settings).value;
    if (!proofingOn(settings, gallery.purpose)) return notFound();

    const now = deps.now();
    const visitorId = await verifyProofCookie(keys.proof, readCookie(request.headers, proofCookieName(gallery.id)), { galleryId: gallery.id });
    if (!visitorId) return notIdentified();
    if (gallery.access === 'password') {
      const access = readCookie(request.headers, accessCookieName(gallery.id));
      if (!(await verifyAccessCookie(keys.access, access, { galleryId: gallery.id, passwordVersion: gallery.password_version, now }))) {
        return error(401, 'GALLERY_LOCKED', 'Enter the gallery password.', deps);
      }
    }

    const text = await boundedText(request);
    const parsed = text === null ? ({ ok: false, message: 'Too many changes at once.' } as const) : parseProofOps(text);
    if (!parsed.ok) return json(400, { error: 'Invalid parameters', errorCode: 'INVALID_PARAMS', details: { message: parsed.message } }, deps);

    const rule = visitorRule('proof', visitorId);
    const windowStart = visitorWindowStart(now, rule.windowSeconds);
    let count: number;
    try {
      count = (await deps.db.first<{ count: number }>(hitRateLimitStatement(rule.bucket, windowStart)))?.count ?? 0;
    } catch {
      throw new Unavailable();
    }
    if (count > rule.limit) {
      const retryAfter = Math.max(1, Math.ceil((Date.parse(windowStart) + rule.windowSeconds * 1000 - now.getTime()) / 1000));
      return json(
        429,
        { error: 'Too many requests', errorCode: 'RATE_LIMITED', details: { message: 'Too many changes. Try again in a few minutes.', retryAfterSeconds: retryAfter } },
        deps,
        { 'Retry-After': String(retryAfter) },
      );
    }

    const gated = gateGroups(groupProofOps(parsed.ops), settings.proofing);
    const plan = flushPlan({ galleryId: gallery.id, visitorId, groups: gated.groups });
    let results: { rows: Record<string, unknown>[] }[];
    try {
      results = await deps.db.batch<Record<string, unknown>>(plan.statements);
    } catch {
      throw new Unavailable();
    }
    const photos = (results[0]?.rows ?? []) as ProofPhotoRow[];
    const lists = (results[1]?.rows ?? []) as ProofListRow[];
    const counted = (results[results.length - 1]?.rows ?? []) as ProofCountRow[];
    const refused = [...gated.refused, ...plan.decide(photos, lists)].sort((a, b) => a.i - b.i);
    const counts = {
      favourites: counted.find((r) => r.kind === 'favourites')?.count ?? 0,
      rejected: counted.find((r) => r.kind === 'rejected')?.count ?? 0,
    };
    const result: ProofResult = { applied: parsed.ops.length - refused.length, refused, counts };
    return json(200, { data: result }, deps);
  } catch (caught) {
    logger.error({ event: 'gallery_proof_unavailable', kind: caught instanceof Unavailable ? 'd1' : 'other' });
    return error(503, 'GALLERY_UNAVAILABLE', 'The gallery is not available right now.', deps);
  }
}
