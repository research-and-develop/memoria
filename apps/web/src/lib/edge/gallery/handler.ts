import { logger } from '@repo/logger';
import { isUuid } from '@repo/core/validation';

import {
  sharedListPhotosStatement,
  sharedListStatement,
  stateListsStatement,
  type SharedListPhotoRow,
  type SharedListRow,
} from '../../db/queries/favorite_lists/public';
import { stateMembersStatement } from '../../db/queries/favorites/public';
import { galleryBySlugStatement, toPublicGalleryRow, type PublicGalleryDbRow, type PublicGalleryRow } from '../../db/queries/galleries/public';
import { publicSetsStatement, type PublicSetRow } from '../../db/queries/photo_sets/public';
import { PUBLIC_PHOTO_PAGE, publicPhotosStatement, type PublicPhotoRow } from '../../db/queries/photos/public';
import { stateRetouchStatement } from '../../db/queries/retouch_requests/public';
import { gallerySettingsStatement, toSiteSettingRow, type SiteSettingDbRow } from '../../db/queries/site_settings/public';
import { stateVisitorsStatement } from '../../db/queries/visitors/public';
import { parseGallerySettings } from '../../galleries/gallerySettings';
import { displayKey } from '../../galleries/keys';
import { decodeCursor } from '../../galleries/sortKey';
import {
  proofCookieCandidates,
  toVisitorState,
  type StateListRow,
  type StateMemberRow,
  type StateRetouchRow,
  type StateVisitorRow,
  type VisitorState,
} from '../../proofing/state';
import { isSecureRequest, readCookie } from '../../security/request';
import type { GalleryRoute } from '../routes';
import {
  VISITOR_COOKIE,
  VISITOR_TTL_SECONDS,
  PROOF_TTL_SECONDS,
  accessCookieName,
  continueCandidate,
  downloadCookieName,
  mintVisitorCookie,
  proofCookieName,
  setCookieHeader,
  signProofCookie,
  verifyAccessCookie,
  verifyContinueToken,
  verifyDownloadCookie,
  verifyPreviewToken,
  verifyProofCookie,
  verifyVisitorCookie,
} from './access';
import type { EdgeGalleryDeps } from './deps';
import { galleryHeaders } from './headers';
import { injectGallery } from './inject';
import { galleryErrorPage, galleryPageHtml } from './pages';
import { galleryGateView, galleryPageView, showsFilenames, viewPage, viewSets, viewSharedList, viewStudio, type GalleryView, type ViewPage, type ViewSet, type ViewStudio } from './view';

/**
 * `/g/<slug>` and `/g/<slug>/data` (plan p06 D6.1, D6.5, D6.8, D6.12): one handler for `worker.ts` and
 * the development route handlers. Per request: ONE D1 batch (the gallery by slug + the studio row),
 * the access decision (fresh every time), then the sets and photo page from `deps.cache` or D1.
 * A view writes nothing to D1. Logs never carry a slug, a gallery id or a query string.
 *
 * Access: a deleted or unknown gallery → 404; a draft → 404 unless `?preview=` holds a valid preview
 * token (it opens a password draft too); a published link gallery → open; a published password gallery
 * → open with a valid `mg_` cookie for its current `password_version`, else the gate (the page) or 401
 * (`/data`). Password galleries and previews need the derived keys: without them → 503
 * (`gallery_key_missing`); link galleries still open (without the visitor cookie).
 *
 * Proofing (plan p07 D7.8): on a page request with `mp_` cookies, the visitor's state reads join the
 * FIRST batch (by slug and the cookies' unverified ids: the gallery id, which names the cookie and is in
 * its MAC, is not known yet); once the gallery is read, only the id whose MAC verifies is kept, and only
 * for a published gallery that opened. The state goes into `view.me`, never into the cache. `/data`
 * carries none. With filenames shown, the cached photo tuples carry them (a settings change bumps
 * `content_version`, so the cache key changes).
 */
const CACHE_ORIGIN = 'https://cache.internal';
const CACHE_TTL_SECONDS = 86_400;

type Access = 'open' | 'gate' | 'not-found' | 'no-key';
type FirstView = { sets: ViewSet[]; page: ViewPage | null };

/** `…/g/<id>/<content_version>/first/start` for the first view, `…/<setId>/<cursor|start>` for a page (D6.8). */
export function galleryCacheKey(gallery: Pick<PublicGalleryRow, 'id' | 'content_version'>, setId: string | 'first', cursor: string | null): string {
  return `${CACHE_ORIGIN}/g/${gallery.id}/${gallery.content_version}/${setId}/${cursor ?? 'start'}`;
}

class Unavailable extends Error {}

/** Also the protected image route's (image.ts): it passes the cached row, so only these fields are read. */
export async function decideAccess(request: Request, gallery: Pick<PublicGalleryRow, 'id' | 'status' | 'access' | 'password_version'>, deps: EdgeGalleryDeps): Promise<Access> {
  const keys = deps.config.keys;
  const now = deps.now();
  if (gallery.status === 'draft') {
    if (!keys) return 'no-key';
    const preview = new URL(request.url).searchParams.get('preview');
    return (await verifyPreviewToken(keys.preview, preview, { galleryId: gallery.id, now })) ? 'open' : 'not-found';
  }
  if (gallery.access === 'link') return 'open';
  if (!keys) return 'no-key';
  const cookie = readCookie(request.headers, accessCookieName(gallery.id));
  return (await verifyAccessCookie(keys.access, cookie, { galleryId: gallery.id, passwordVersion: gallery.password_version, now })) ? 'open' : 'gate';
}

/**
 * A protected image (image.ts, D6.23) also opens with a valid `?preview=` token at ANY status: a draft's
 * preview, and the studio's own lists (manager thumbnails, list covers) of any gallery. The page itself
 * keeps `decideAccess`'s rule (a preview opens drafts only).
 */
export async function imagePreviewOpens(request: Request, galleryId: string, deps: EdgeGalleryDeps): Promise<boolean> {
  const keys = deps.config.keys;
  const preview = new URL(request.url).searchParams.get('preview');
  if (!keys || preview === null) return false;
  return verifyPreviewToken(keys.preview, preview, { galleryId, now: deps.now() });
}

async function cachedJson<T>(deps: EdgeGalleryDeps, key: string): Promise<T | null> {
  try {
    const hit = await deps.cache.match(key);
    return hit ? ((await hit.json()) as T) : null;
  } catch {
    return null;
  }
}

/** A separate INTERNAL response for the cache (public, no cookie), never the outgoing one (D6.8). */
function storeJson(deps: EdgeGalleryDeps, key: string, value: unknown): void {
  const entry = new Response(JSON.stringify(value), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}` },
  });
  deps.waitUntil(deps.cache.put(key, entry).catch(() => logger.warn({ event: 'gallery_cache_put_failed' })));
}

const withFilenames = (gallery: PublicGalleryRow) => showsFilenames(parseGallerySettings(gallery.settings).value, gallery.purpose);

async function firstView(gallery: PublicGalleryRow, deps: EdgeGalleryDeps): Promise<{ value: FirstView; hit: boolean }> {
  const key = galleryCacheKey(gallery, 'first', null);
  const cached = await cachedJson<FirstView>(deps, key);
  if (cached) return { value: cached, hit: true };
  const sets = await deps.db.all<PublicSetRow>(publicSetsStatement(gallery.id));
  const first = sets[0];
  const page = first
    ? viewPage(first.id, await deps.db.all<PublicPhotoRow>(publicPhotosStatement(gallery.id, first.id, '', PUBLIC_PHOTO_PAGE + 1, withFilenames(gallery))))
    : null;
  const value: FirstView = { sets: viewSets(sets), page };
  storeJson(deps, key, value);
  return { value, hit: false };
}

/** A further page, or null when the set is not this gallery's (or the cursor is malformed) → 404. */
async function dataPage(gallery: PublicGalleryRow, url: URL, deps: EdgeGalleryDeps): Promise<{ value: ViewPage; hit: boolean } | null> {
  const setId = url.searchParams.get('set');
  const cursor = url.searchParams.get('cursor');
  if (!isUuid(setId)) return null;
  const after = cursor === null ? '' : decodeCursor(cursor);
  if (after === null) return null;
  const key = galleryCacheKey(gallery, setId, cursor);
  const cached = await cachedJson<ViewPage>(deps, key);
  if (cached) return { value: cached, hit: true };
  const rows = await deps.db.all<PublicPhotoRow>(publicPhotosStatement(gallery.id, setId, after, PUBLIC_PHOTO_PAGE + 1, withFilenames(gallery)));
  // Nothing: an empty set of this gallery (200), or a set of another one (404). The join already
  // refused the foreign set's photos; this rare second read only tells the two apart.
  if (rows.length === 0) {
    const sets = await deps.db.all<PublicSetRow>(publicSetsStatement(gallery.id));
    if (!sets.some((s) => s.id === setId)) return null;
  }
  const value = viewPage(setId, rows);
  storeJson(deps, key, value);
  return { value, hit: false };
}

/** The link preview's image (D6.14): link galleries only; a protected one's through the image route (D6.23), absolute. */
function ogImage(request: Request, gallery: PublicGalleryRow, view: GalleryView, mediaBaseUrl: string | null): string | null {
  if (view.kind !== 'gallery' || gallery.access !== 'link') return null;
  const cover = view.gallery.cover;
  if (!cover) return null;
  if (gallery.delivery === 'protected') return `${new URL(request.url).origin}/g/${gallery.slug}/i/${cover.id}/${cover.rev}/display.${cover.ext}`;
  return mediaBaseUrl ? `${mediaBaseUrl}/${displayKey(gallery.id, cover.id, cover.rev, cover.ext)}` : null;
}

/** The `mv` cookie to set: none when a valid one came in, or when there are no keys. */
async function visitorCookie(request: Request, deps: EdgeGalleryDeps): Promise<string | null> {
  const keys = deps.config.keys;
  if (!keys) return null;
  if (await verifyVisitorCookie(keys.visitor, readCookie(request.headers, VISITOR_COOKIE))) return null;
  const secure = isSecureRequest(request.headers, request.url);
  return setCookieHeader(VISITOR_COOKIE, await mintVisitorCookie(keys.visitor), { maxAge: VISITOR_TTL_SECONDS, secure });
}

/**
 * This gallery's visitor (D7.8): the `mp_` cookie whose MAC verifies, on a published gallery; else null.
 * With it, whether their `mk_` opens downloads of a PIN gallery (p09 D9.10: the view then asks for no PIN).
 */
async function visitorState(
  request: Request,
  gallery: PublicGalleryRow,
  state: StateRows | null,
  deps: EdgeGalleryDeps,
): Promise<{ me: VisitorState | null; pinOk: boolean; proofCookie: string | null }> {
  const keys = deps.config.keys;
  const none = { me: null, pinOk: false, proofCookie: null };
  if (!state || !keys || gallery.status !== 'published') return none;
  // *Continue on another device* (D7.16): a live token for this gallery, whose visitor still exists, wins
  // over the cookie this browser holds, and sets that visitor's `mp_` here.
  const token = new URL(request.url).searchParams.get('continue');
  const continued = token ? await verifyContinueToken(keys.proof, token, { galleryId: gallery.id, now: deps.now() }) : null;
  const visitorId =
    continued && state.visitors.some((v) => v.id === continued)
      ? continued
      : await verifyProofCookie(keys.proof, readCookie(request.headers, proofCookieName(gallery.id)), { galleryId: gallery.id });
  if (!visitorId) return none;
  const proofCookie =
    visitorId === continued
      ? setCookieHeader(proofCookieName(gallery.id), await signProofCookie(keys.proof, { galleryId: gallery.id, visitorId }), {
          maxAge: PROOF_TTL_SECONDS,
          secure: isSecureRequest(request.headers, request.url),
        })
      : null;
  const pinOk =
    gallery.has_download_pin &&
    (await verifyDownloadCookie(keys.download, readCookie(request.headers, downloadCookieName(gallery.id)), {
      galleryId: gallery.id,
      visitorId,
      pinVersion: gallery.download_pin_version,
      now: deps.now(),
    }));
  return { me: toVisitorState(visitorId, state), pinOk, proofCookie };
}

function jsonError(status: number, error: string, errorCode: string, deps: EdgeGalleryDeps, head: boolean): Response {
  const headers = galleryHeaders({ mediaBaseUrl: deps.config.mediaBaseUrl, kind: 'data' });
  headers.set('Cache-Control', 'private, no-store');
  return new Response(head ? null : JSON.stringify({ error, errorCode }), { status, headers });
}

function failure(route: GalleryRoute, kind: 'not-found' | 'unavailable', deps: EdgeGalleryDeps, head: boolean): Promise<Response> | Response {
  if (route.kind === 'data') {
    return kind === 'not-found'
      ? jsonError(404, 'This gallery or page does not exist.', 'NOT_FOUND', deps, head)
      : jsonError(503, 'The gallery is not available right now.', 'GALLERY_UNAVAILABLE', deps, head);
  }
  return galleryErrorPage(deps.assets, kind === 'not-found' ? 'notFound' : 'unavailable', { mediaBaseUrl: deps.config.mediaBaseUrl, head });
}

/** `?list=<token>` (D7.17): the list, or null when the token names none (a revoked link), and its photos. */
type SharedRows = { list: SharedListRow | null; photos: SharedListPhotoRow[] };

/** A share token's shape (16 bytes base64url, `ck_favorite_lists_share`), else null: anything else is never read. */
function sharedListToken(value: string | null): string | null {
  return value && /^[A-Za-z0-9_-]{22}$/.test(value) ? value : null;
}

type StateRows = { visitors: StateVisitorRow[]; lists: StateListRow[]; members: StateMemberRow[]; retouch: StateRetouchRow[] };

async function readGallery(
  route: GalleryRoute,
  request: Request,
  deps: EdgeGalleryDeps,
): Promise<{ gallery: PublicGalleryRow | null; studio: ViewStudio; state: StateRows | null; shared: SharedRows | null }> {
  // The proofing state rides on the page only, and only when the browser holds an `mp_` cookie at all.
  // A continue link's visitor (D7.16) joins them, unverified like the cookies' ids.
  const continued = route.kind === 'page' ? continueCandidate(new URL(request.url).searchParams.get('continue')) : null;
  const candidates =
    route.kind === 'page' && deps.config.keys ? [...new Set([...proofCookieCandidates(request.headers.get('cookie')), ...(continued ? [continued] : [])])] : [];
  const stateStatements =
    candidates.length > 0
      ? [
          stateVisitorsStatement(route.slug, candidates),
          stateListsStatement(route.slug, candidates),
          stateMembersStatement(route.slug, candidates),
          stateRetouchStatement(route.slug, candidates),
        ]
      : [];
  // A shared list (D7.17): read with the gallery, by the slug and the token; the access is decided after.
  const listToken = route.kind === 'page' ? sharedListToken(new URL(request.url).searchParams.get('list')) : null;
  const sharedStatements = listToken ? [sharedListStatement(route.slug, listToken), sharedListPhotosStatement(route.slug, listToken)] : [];
  try {
    const [galleryResult, settingsResult, ...stateResults] = await deps.db.batch<Record<string, unknown>>([
      galleryBySlugStatement(route.slug),
      gallerySettingsStatement(),
      ...stateStatements,
      ...sharedStatements,
    ]);
    const galleryRow = galleryResult?.rows[0] as PublicGalleryDbRow | undefined;
    const settings = new Map(((settingsResult?.rows ?? []) as SiteSettingDbRow[]).map((row) => toSiteSettingRow(row)).map((row) => [row.key, row.value] as const));
    const rowsOf = <T,>(i: number) => (stateResults[i]?.rows ?? []) as T[];
    const state: StateRows | null =
      stateStatements.length > 0
        ? { visitors: rowsOf<StateVisitorRow>(0), lists: rowsOf<StateListRow>(1), members: rowsOf<StateMemberRow>(2), retouch: rowsOf<StateRetouchRow>(3) }
        : null;
    const shared: SharedRows | null = listToken
      ? { list: (rowsOf<SharedListRow>(stateStatements.length)[0] ?? null) as SharedListRow | null, photos: rowsOf<SharedListPhotoRow>(stateStatements.length + 1) }
      : null;
    return {
      state,
      shared,
      gallery: galleryRow ? toPublicGalleryRow(galleryRow) : null,
      // Read fresh on every request, never from the photo cache: a new name or logo shows at once.
      studio: viewStudio(settings.get('studio') ?? null, deps.config.appName, { branding: settings.get('branding') ?? null, mediaBaseUrl: deps.config.mediaBaseUrl }),
    };
  } catch {
    throw new Unavailable();
  }
}

export async function handleGalleryRequest(request: Request, route: GalleryRoute, deps: EdgeGalleryDeps): Promise<Response> {
  const head = request.method === 'HEAD';
  try {
    const { gallery, studio, state, shared } = await readGallery(route, request, deps);
    if (!gallery) return await failure(route, 'not-found', deps, head);
    const access = await decideAccess(request, gallery, deps);
    if (access === 'not-found') return await failure(route, 'not-found', deps, head);
    if (access === 'no-key') {
      logger.error({ event: 'gallery_key_missing' });
      return await failure(route, 'unavailable', deps, head);
    }
    const cookie = await visitorCookie(request, deps);

    if (route.kind === 'data') {
      if (access === 'gate') return jsonError(401, 'Enter the gallery password.', 'GALLERY_LOCKED', deps, head);
      const page = await dataPage(gallery, new URL(request.url), deps);
      if (!page) return await failure(route, 'not-found', deps, head);
      const headers = galleryHeaders({ mediaBaseUrl: deps.config.mediaBaseUrl, kind: 'data' });
      headers.set('X-Gallery-Cache', page.hit ? 'hit' : 'miss');
      if (cookie) headers.append('Set-Cookie', cookie);
      return new Response(head ? null : JSON.stringify({ data: page.value }), { status: 200, headers });
    }

    const shell = await galleryPageHtml(deps.assets, 'shell');
    if (shell === null) return await failure(route, 'unavailable', deps, head);
    let view: GalleryView;
    let hit: boolean | null = null;
    let proofCookie: string | null = null;
    if (access === 'gate') {
      view = galleryGateView({ gallery, studio, turnstileSiteKey: deps.config.turnstileSiteKey });
    } else if (shared) {
      // A shared list (D7.17), past the gallery's access: read-only, its own photos only; a revoked link → 404.
      if (!shared.list) return await failure(route, 'not-found', deps, head);
      const settings = parseGallerySettings(gallery.settings).value;
      view = galleryPageView({
        gallery,
        studio,
        mediaBaseUrl: deps.config.mediaBaseUrl,
        sets: [],
        page: null,
        sharedList: viewSharedList({ list: shared.list, photos: shared.photos, settings, purpose: gallery.purpose }),
      });
    } else {
      const first = await firstView(gallery, deps);
      hit = first.hit;
      const { me, pinOk, proofCookie: continuedCookie } = await visitorState(request, gallery, state, deps);
      proofCookie = continuedCookie;
      view = galleryPageView({
        gallery,
        studio,
        mediaBaseUrl: deps.config.mediaBaseUrl,
        ...first.value,
        hasKeys: deps.config.keys !== null,
        turnstileSiteKey: deps.config.turnstileSiteKey,
        me,
        downloadPinOk: pinOk,
      });
    }
    let html: string;
    try {
      html = injectGallery(shell, view, { ogImage: ogImage(request, gallery, view, deps.config.mediaBaseUrl) });
    } catch {
      logger.error({ event: 'gallery_shell_missing', page: 'shell', reason: 'marker' });
      return await failure(route, 'unavailable', deps, head);
    }
    const headers = galleryHeaders({ mediaBaseUrl: deps.config.mediaBaseUrl, kind: 'page' });
    if (hit !== null) headers.set('X-Gallery-Cache', hit ? 'hit' : 'miss');
    if (cookie) headers.append('Set-Cookie', cookie);
    if (proofCookie) headers.append('Set-Cookie', proofCookie);
    return new Response(head ? null : html, { status: 200, headers });
  } catch (error) {
    // A D1 error (or anything unexpected): never the slug, the id or the query string in the log.
    logger.error({ event: 'gallery_unavailable', kind: error instanceof Unavailable ? 'd1' : 'other' });
    return failure(route, 'unavailable', deps, head);
  }
}
