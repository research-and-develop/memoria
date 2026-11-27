/**
 * A visitor's proofing state on the page (plan p07 D7.8): what `worker.ts` injects as `view.me` when the
 * request carries a valid `mp_` cookie for the gallery. Pure and IMPORT-FREE (the edge builds it).
 * Built from the page-state reads (the `public.ts` builders), which return only ready, visible photos.
 * Never cached: the photo JSON in the cache stays per gallery (D6.8).
 */
export type StateVisitorRow = { id: string; name: string | null; email: string | null };
export type StateListRow = {
  id: string;
  visitor_id: string;
  kind: 'favourites' | 'rejected' | 'named';
  name: string | null;
  submitted_at: string | null;
  reopened_at: string | null;
  submit_count: number;
  note: string | null;
  shared: number;
};
export type StateMemberRow = { list_id: string; photo_id: string };
export type StateRetouchRow = { visitor_id: string; photo_id: string; kind: string };

export type VisitorList = { id: string; name: string; shared: boolean; photos: string[] };

export type VisitorState = {
  /** What the row holds (D7.23: the client asks again, prefilled, when the setting now needs more). */
  name: string | null;
  email: string | null;
  /** The favourites list: the selection (D7.9). */
  selection: { submittedAt: string | null; reopenedAt: string | null; submitCount: number; note: string | null };
  favourites: string[];
  rejected: string[];
  /** Named lists (M3), oldest first. */
  lists: VisitorList[];
  /** Retouch requests (M2): photo id → kinds. */
  retouch: Record<string, string[]>;
};

/**
 * The state of `visitorId` from the rows the batch read for every candidate id (rows of another visitor,
 * read before the cookie's MAC was checked, are dropped here). Null when the visitor has no row.
 */
export function toVisitorState(
  visitorId: string,
  rows: { visitors: readonly StateVisitorRow[]; lists: readonly StateListRow[]; members: readonly StateMemberRow[]; retouch: readonly StateRetouchRow[] },
): VisitorState | null {
  const visitor = rows.visitors.find((v) => v.id === visitorId);
  if (!visitor) return null;
  const lists = rows.lists.filter((l) => l.visitor_id === visitorId);
  const photosOf = new Map<string, string[]>(lists.map((l) => [l.id, []]));
  for (const m of rows.members) photosOf.get(m.list_id)?.push(m.photo_id);
  const favourites = lists.find((l) => l.kind === 'favourites');
  const rejected = lists.find((l) => l.kind === 'rejected');
  const retouch: Record<string, string[]> = {};
  for (const r of rows.retouch) if (r.visitor_id === visitorId) (retouch[r.photo_id] ??= []).push(r.kind);
  return {
    name: visitor.name,
    email: visitor.email,
    selection: {
      submittedAt: favourites?.submitted_at ?? null,
      reopenedAt: favourites?.reopened_at ?? null,
      submitCount: favourites?.submit_count ?? 0,
      note: favourites?.note ?? null,
    },
    favourites: favourites ? (photosOf.get(favourites.id) ?? []) : [],
    rejected: rejected ? (photosOf.get(rejected.id) ?? []) : [],
    lists: lists.filter((l) => l.kind === 'named').map((l) => ({ id: l.id, name: l.name ?? '', shared: l.shared === 1, photos: photosOf.get(l.id) ?? [] })),
    retouch,
  };
}

/** At most this many `mp_` cookies are tried per request (a browser holds one per gallery it proofed). */
export const STATE_MAX_CANDIDATES = 20;

const PROOF_COOKIE_RE = /^mp_[0-9a-f]{12}$/;
const VISITOR_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The visitor ids of the well-formed `mp_` cookies of a request, unverified: the page-state reads need
 * them in the FIRST batch, before the gallery id (which names the cookie and is in its MAC) is known.
 * The reads are bound to the gallery's slug in SQL, and only the id whose MAC verifies is kept.
 */
export function proofCookieCandidates(cookieHeader: string | null): string[] {
  if (!cookieHeader) return [];
  const ids = new Set<string>();
  for (const part of cookieHeader.split(';')) {
    const [name, value] = part.trim().split('=');
    if (!name || !value || !PROOF_COOKIE_RE.test(name)) continue;
    const [v, id] = value.split('.');
    if (v === 'v1' && id && VISITOR_ID_RE.test(id)) ids.add(id);
    if (ids.size >= STATE_MAX_CANDIDATES) break;
  }
  return [...ids];
}
