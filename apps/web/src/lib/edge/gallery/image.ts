import { logger } from '@repo/logger';

import { galleryBySlugStatement, toPublicGalleryRow, type PublicGalleryDbRow, type PublicGalleryRow } from '../../db/queries/galleries/public';
import { publicImageBySlugStatement, publicImageStatement, type PublicImageRow } from '../../db/queries/photos/public';
import { displayKey, thumbKey, type DerivativeExtension } from '../../galleries/keys';
import type { EdgeGalleryDeps } from './deps';
import { decideAccess, imagePreviewOpens } from './handler';

/**
 * Protected delivery (plan p06 D6.19, D6.21–D6.23): `/g/<slug>/i/<photoId>/<rev>/<thumb|display>.<ext>`,
 * answered by `worker.ts` for galleries whose `delivery` is `protected`, so removed access stops the
 * images too. Their derivatives live in the private bucket (`deps.media`); nothing public has them.
 *
 * Per request: the gallery row from the isolate cache (60 s, `globalThis`) or D1; access as the page
 * decides it, or a valid `preview` token at any status (drafts, and the studio's own lists); then ONE
 * bounded read (this photo of this gallery at this `rev`, ready; visible unless a preview token came), batched with the gallery
 * read on a cache miss; then the object, its body STREAMED (no buffering, no CPU per byte).
 * Every refusal is the same 404; a D1 error is 503. Logs never carry a slug, an id or a query string.
 */
export type ImageRoute = { slug: string; photoId: string; rev: string; variant: 'thumb' | 'display'; ext: DerivativeExtension };


export const IMAGE_CACHE_SECONDS = 86_400;
/** As `ROBOTS_TAG` in ../routes.ts (not imported: routes.ts imports this module). */
const ROBOTS_TAG = 'noindex, nofollow';
const ROW_TTL_MS = 60_000;
const ROW_CACHE_MAX = 200;

type CachedGallery = Pick<PublicGalleryRow, 'id' | 'status' | 'access' | 'password_version' | 'delivery'>;
type RowCache = Map<string, { row: CachedGallery; at: number }>;

/** Per isolate, on `globalThis` (never a module `let`: bundles may duplicate modules). Insertion order = age. */
function rowCache(): RowCache {
  const g = globalThis as { __memoriaImageGalleries?: RowCache };
  g.__memoriaImageGalleries ??= new Map();
  return g.__memoriaImageGalleries;
}

function remember(slug: string, row: CachedGallery, now: number): void {
  const cache = rowCache();
  cache.delete(slug);
  cache.set(slug, { row, at: now });
  while (cache.size > ROW_CACHE_MAX) cache.delete(cache.keys().next().value as string);
}

/** Test-only: forget the isolate's cached rows. */
export function clearImageRowCache(): void {
  rowCache().clear();
}

const CONTENT_TYPES: Record<DerivativeExtension, string> = { webp: 'image/webp', jpg: 'image/jpeg' };

function notFound(head: boolean): Response {
  return new Response(head ? null : 'Not found', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': ROBOTS_TAG },
  });
}

class Unavailable extends Error {}

/** The gallery and, in the same round trip when it is not cached, the photo check. */
async function readRows(route: ImageRoute, deps: EdgeGalleryDeps): Promise<{ gallery: CachedGallery | null; photo: PublicImageRow | null | undefined }> {
  const now = deps.now().getTime();
  const hit = rowCache().get(route.slug);
  if (hit && now - hit.at < ROW_TTL_MS) return { gallery: hit.row, photo: undefined };
  return readFresh(route, deps, now);
}

async function readFresh(route: ImageRoute, deps: EdgeGalleryDeps, now: number): Promise<{ gallery: CachedGallery | null; photo: PublicImageRow | null | undefined }> {
  try {
    const [galleryResult, photoResult] = await deps.db.batch<Record<string, unknown>>([
      galleryBySlugStatement(route.slug),
      publicImageBySlugStatement(route.slug, route.photoId, route.rev),
    ]);
    const dbRow = galleryResult?.rows[0] as PublicGalleryDbRow | undefined;
    if (!dbRow) {
      rowCache().delete(route.slug);
      return { gallery: null, photo: null };
    }
    const full = toPublicGalleryRow(dbRow);
    const row: CachedGallery = { id: full.id, status: full.status, access: full.access, password_version: full.password_version, delivery: full.delivery };
    remember(route.slug, row, now);
    return { gallery: row, photo: (photoResult?.rows[0] as PublicImageRow | undefined) ?? null };
  } catch {
    throw new Unavailable();
  }
}

export async function handleImageRequest(request: Request, route: ImageRoute, deps: EdgeGalleryDeps): Promise<Response> {
  const head = request.method === 'HEAD';
  try {
    /** Null = refused; else whether a preview token opened it (it alone may see a hidden photo). */
    const decide = async (row: CachedGallery | null): Promise<{ preview: boolean } | null> => {
      if (!row || row.delivery !== 'protected') return null;
      if (await imagePreviewOpens(request, row.id, deps)) return { preview: true };
      return (await decideAccess(request, row, deps)) === 'open' ? { preview: false } : null;
    };
    let { gallery, photo: batched } = await readRows(route, deps);
    let access = await decide(gallery);
    // The cached row may only GRANT (its 60 s is the accepted revocation lag, D6.23). A refusal from it is
    // decided again on a fresh read: a gallery just published, or a password just changed (a new cookie),
    // must not show broken images for a minute because the manager's thumbnails cached the old row.
    if (!access && batched === undefined) {
      ({ gallery, photo: batched } = await readFresh(route, deps, deps.now().getTime()));
      access = await decide(gallery);
    }
    if (!gallery || !access) return notFound(head);
    const preview = access.preview;

    let photo = batched;
    if (photo === undefined) {
      try {
        photo = await deps.db.first<PublicImageRow>(publicImageStatement(gallery.id, route.photoId, route.rev));
      } catch {
        throw new Unavailable();
      }
    }
    // A hidden photo: only for a preview token (the studio's manager lists it; a client's view never does).
    if (!photo || photo.ext !== route.ext || (photo.hidden !== 0 && !preview)) return notFound(head);

    const key = (route.variant === 'thumb' ? thumbKey : displayKey)(gallery.id, route.photoId, route.rev, route.ext);
    const object = await deps.media.get(key);
    if (!object) {
      logger.warn({ event: 'gallery_image_missing' });
      return notFound(head);
    }
    const headers = new Headers({
      'Content-Type': CONTENT_TYPES[route.ext],
      'Cache-Control': `private, max-age=${IMAGE_CACHE_SECONDS}`,
      ETag: object.etag,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': ROBOTS_TAG,
    });
    const ifNoneMatch = request.headers.get('If-None-Match');
    const notModified = ifNoneMatch !== null && ifNoneMatch.split(',').some((tag) => tag.trim() === object.etag);
    if (!notModified) headers.set('Content-Length', String(object.size));
    if (notModified || head) {
      // The body is never read: cancelling it releases the stream without fetching the bytes.
      void object.body.cancel().catch(() => {});
      return new Response(null, { status: notModified ? 304 : 200, headers });
    }
    return new Response(object.body, { status: 200, headers });
  } catch (error) {
    logger.error({ event: 'gallery_image_unavailable', kind: error instanceof Unavailable ? 'd1' : 'other' });
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': ROBOTS_TAG } });
  }
}
