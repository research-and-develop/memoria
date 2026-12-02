import { logger } from '@repo/logger';
import { blobUrlMode, blobUrls, type BlobUrls } from '@repo/platform/blobUrls';
import type { Statement } from '@repo/platform/ports';

import { upsertDownloadEventStatement } from '../../db/queries/download_events/public';
import { galleryBySlugStatement, toPublicGalleryRow, type PublicGalleryDbRow, type PublicGalleryRow } from '../../db/queries/galleries/public';
import { upsertPhotoDownloadsStatement } from '../../db/queries/photo_downloads/public';
import { downloadSetsBySlugStatement } from '../../db/queries/photo_sets/public';
import { downloadPageStatement, downloadPhotoStatement, type DownloadPhotoRow } from '../../db/queries/photos/public';
import { hitRateLimitStatement, withinRateLimits } from '../../db/queries/rate_limits/public';
import { stateVisitorsStatement } from '../../db/queries/visitors/public';
import { downloadIpRule, downloadVisitorRule } from '../../downloads/limits';
import { downloadRights } from '../../downloads/rights';
import { derivativeBucket, displayKey, originalKey } from '../../galleries/keys';
import { downloadMode, parseGallerySettings } from '../../galleries/gallerySettings';
import { visitorWindowStart } from '../../proofing/limits';
import { identityComplete } from '../../proofing/parseVisitorInput';
import { proofCookieCandidates, type StateVisitorRow } from '../../proofing/state';
import { ipHash } from '../../security/ipHash';
import { clientIp, isSameOrigin, readCookie } from '../../security/request';
import { accessCookieName, downloadCookieName, proofCookieName, verifyAccessCookie, verifyDownloadCookie, verifyProofCookie } from './access';
import { readBoundedText } from './body';
import type { EdgeGalleryDeps } from './deps';
import {
  DOWNLOAD_BATCH,
  DOWNLOAD_MAX_BYTES,
  downloadFileName,
  encodeCursor,
  parseDownloadRequest,
  type DownloadRequest,
  type DownloadSize,
} from './downloadRequest';
import { galleryHeaders } from './headers';

/**
 * `POST /g/<slug>/download` (plan p09 D9.5), answered by `worker.ts`: up to 40 presigned GETs of 15
 * minutes for a single photo, a set's next page or the gallery's next page. In this order, NOTHING
 * written until every check has passed:
 *
 * same-origin (403) → an `mp_` cookie at all (401 `NOT_IDENTIFIED`, no D1) → the body (≤ 4 KB, 400, no
 * D1) → ONE read batch: the gallery by slug, the candidate visitors, the set ids for `all` (404 if no
 * such published-or-draft gallery) → the `mp_` MAC for THIS gallery and its visitor row (401
 * `NOT_IDENTIFIED`; the MAC binds the full gallery id, so the gallery is read first, as in Phase 7) → a
 * password gallery's `mg_` (401 `GALLERY_LOCKED`) → `downloadRights` (403 `DOWNLOAD_NOT_ALLOWED` when the
 * size is not offered, then `IDENTITY_REQUIRED`, then `PIN_REQUIRED` without a valid `mk_`) → the media
 * config (503 `MEDIA_NOT_CONFIGURED`) → ONE write batch: the two rate-limit hits (per visitor, per IP),
 * the page of photos, and the event and counter upserts, which write only when both limits hold and the
 * page is not empty (S9.1) → 429 with `Retry-After` when a limit is passed → the URLs.
 *
 * Originals (full) come from `originals`, presigned with the filename as `Content-Disposition`; web
 * copies are the display copies (D9.3): the public media URL for a public gallery with a media domain,
 * else a presigned GET of the bucket its delivery names. Hidden, deleted, uploading and foreign photos are
 * left out. Logs never carry a slug, an id or a name.
 */
export type DownloadRoute = { slug: string };
export type DownloadFile = { photoId: string; setId: string; name: string; bytes: number | null; url: string };
export type DownloadAnswer = { files: DownloadFile[]; next: string | null };

/** 15 minutes (D9.5): a ZIP asks for each batch as it needs it, so none waits long. */
export const DOWNLOAD_URL_TTL_SECONDS = 900;

class Unavailable extends Error {}

function json(status: number, body: unknown, deps: EdgeGalleryDeps, extra: Record<string, string> = {}): Response {
  const headers = galleryHeaders({ mediaBaseUrl: deps.config.mediaBaseUrl, kind: 'data' });
  headers.set('Cache-Control', 'private, no-store');
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Response(JSON.stringify(body), { status, headers });
}

const error = (status: number, errorCode: string, message: string, deps: EdgeGalleryDeps, extra?: Record<string, string>) =>
  json(status, { error: message, errorCode, details: { message } }, deps, extra);

/** The page a request asks for: what the batch reads (`read`, one more than a page for the set's end) and embeds (`page`). */
type Plan = { read: Statement; page: Statement; setId: string | null; nextSet: string | null; kind: DownloadRequest['kind'] };

function planOf(request: DownloadRequest, galleryId: string, sets: readonly string[], visitorId: string): Plan | 'unknown-set' | 'empty' {
  switch (request.kind) {
    case 'single': {
      const read = downloadPhotoStatement(galleryId, request.photoId);
      return { read, page: read, setId: null, nextSet: null, kind: 'single' };
    }
    case 'set': {
      const after = request.cursor?.afterSortKey ?? '';
      return {
        read: downloadPageStatement(galleryId, request.setId, after, DOWNLOAD_BATCH + 1),
        page: downloadPageStatement(galleryId, request.setId, after, DOWNLOAD_BATCH),
        setId: request.setId,
        nextSet: null,
        kind: 'set',
      };
    }
    case 'all':
    case 'favourites': {
      // The visitor's favourites walk the gallery the same way, set by set (T9.6).
      const only = request.kind === 'favourites' ? visitorId : null;
      const current = request.cursor?.setId ?? sets[0];
      if (!current) return 'empty';
      const index = sets.indexOf(current);
      if (index < 0) return 'unknown-set';
      const after = request.cursor?.afterSortKey ?? '';
      return {
        read: downloadPageStatement(galleryId, current, after, DOWNLOAD_BATCH + 1, only),
        page: downloadPageStatement(galleryId, current, after, DOWNLOAD_BATCH, only),
        setId: current,
        nextSet: sets[index + 1] ?? null,
        kind: request.kind,
      };
    }
  }
}

/** The page's cursor: more in this set → after its last photo; else (`all`) the next set from its start; else null. */
function nextCursor(plan: Plan, rows: readonly DownloadPhotoRow[]): string | null {
  if (plan.kind === 'single' || plan.setId === null) return null;
  if (rows.length > DOWNLOAD_BATCH) return encodeCursor({ setId: plan.setId, afterSortKey: rows[DOWNLOAD_BATCH - 1]!.sort_key });
  return plan.nextSet ? encodeCursor({ setId: plan.nextSet, afterSortKey: '' }) : null;
}

async function fileUrl(urls: BlobUrls, gallery: PublicGalleryRow, photo: DownloadPhotoRow, size: DownloadSize, name: string): Promise<string> {
  if (size === 'full') {
    return urls.readUrl(originalKey(gallery.id, photo.id, photo.content_type, photo.original_rev), { bucket: 'originals', downloadName: name, expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS });
  }
  const key = displayKey(gallery.id, photo.id, photo.rev, photo.ext);
  const bucket = derivativeBucket(gallery.delivery);
  const publicUrl = bucket === 'media' ? urls.publicUrl(key) : null;
  return publicUrl ?? urls.readUrl(key, { bucket, downloadName: name, expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS });
}

export async function handleDownloadRequest(request: Request, route: DownloadRoute, deps: EdgeGalleryDeps): Promise<Response> {
  try {
    if (!isSameOrigin(request)) return error(403, 'FORBIDDEN', 'This request is not allowed.', deps);
    const keys = deps.config.keys;
    if (!keys) {
      logger.error({ event: 'gallery_key_missing' });
      return error(503, 'GALLERY_UNAVAILABLE', 'The gallery is not available right now.', deps);
    }
    const notIdentified = () => error(401, 'NOT_IDENTIFIED', 'Tell us who you are first.', deps);
    const candidates = proofCookieCandidates(request.headers.get('cookie'));
    if (candidates.length === 0) return notIdentified();

    const text = await readBoundedText(request, DOWNLOAD_MAX_BYTES);
    const parsed = text === null ? ({ ok: false, message: 'The request is too large.' } as const) : parseDownloadRequest(text);
    if (!parsed.ok) return json(400, { error: 'Invalid parameters', errorCode: 'INVALID_PARAMS', details: { message: parsed.message } }, deps);
    const req = parsed.request;

    let first: { rows: Record<string, unknown>[] }[];
    try {
      first = await deps.db.batch<Record<string, unknown>>([
        galleryBySlugStatement(route.slug),
        stateVisitorsStatement(route.slug, candidates),
        ...(req.kind === 'all' || req.kind === 'favourites' ? [downloadSetsBySlugStatement(route.slug)] : []),
      ]);
    } catch {
      throw new Unavailable();
    }
    const dbRow = first[0]?.rows[0] as PublicGalleryDbRow | undefined;
    if (!dbRow) return error(404, 'NOT_FOUND', 'This gallery does not exist.', deps);
    const gallery = toPublicGalleryRow(dbRow);

    const now = deps.now();
    const visitorId = await verifyProofCookie(keys.proof, readCookie(request.headers, proofCookieName(gallery.id)), { galleryId: gallery.id });
    const visitor = visitorId ? ((first[1]?.rows ?? []) as StateVisitorRow[]).find((v) => v.id === visitorId) : undefined;
    if (!visitorId || !visitor) return notIdentified();
    if (gallery.access === 'password') {
      const access = readCookie(request.headers, accessCookieName(gallery.id));
      if (!(await verifyAccessCookie(keys.access, access, { galleryId: gallery.id, passwordVersion: gallery.password_version, now }))) {
        return error(401, 'GALLERY_LOCKED', 'Enter the gallery password.', deps);
      }
    }

    const settings = parseGallerySettings(gallery.settings).value;
    const pinOk =
      gallery.has_download_pin &&
      (await verifyDownloadCookie(keys.download, readCookie(request.headers, downloadCookieName(gallery.id)), {
        galleryId: gallery.id,
        visitorId,
        pinVersion: gallery.download_pin_version,
        now,
      }));
    const rights = downloadRights(
      { status: gallery.status, deleted: false, purpose: gallery.purpose, mode: downloadMode(settings, gallery.purpose), hasPin: gallery.has_download_pin },
      { accessOk: true, pinOk, identityOk: identityComplete(visitor, settings.identify) },
    );
    if (!rights.sizes.includes(req.size)) return error(403, 'DOWNLOAD_NOT_ALLOWED', 'Downloads are not available here.', deps);
    if (rights.needIdentity) return error(403, 'IDENTITY_REQUIRED', 'Tell us who you are first.', deps);
    if (rights.needPin) return error(403, 'PIN_REQUIRED', 'Enter the download PIN.', deps);

    const media = deps.config.media;
    if (!media || blobUrlMode({ media, isDevelopment: deps.config.isDevelopment }) === 'none') {
      logger.error({ event: 'download_media_not_configured' });
      return error(503, 'MEDIA_NOT_CONFIGURED', 'Downloads are not available right now.', deps);
    }

    const sets = ((first[2]?.rows ?? []) as { id: string }[]).map((s) => s.id);
    const plan = planOf(req, gallery.id, sets, visitorId);
    if (plan === 'unknown-set') return json(400, { error: 'Invalid parameters', errorCode: 'INVALID_PARAMS', details: { message: 'The download cannot continue. Start it again.' } }, deps);
    if (plan === 'empty') return json(200, { data: { files: [], next: null } satisfies DownloadAnswer }, deps);

    const windowSeconds = downloadVisitorRule(visitorId).windowSeconds;
    const windowStart = visitorWindowStart(now, windowSeconds);
    const rules = [downloadVisitorRule(visitorId), downloadIpRule(await ipHash(clientIp(request), deps.config.hashSalt ?? '', now))];
    const guard = withinRateLimits(rules.map((r) => ({ bucket: r.bucket, windowStart, limit: r.limit })));
    const at = now.toISOString();
    const writes: Statement[] = [
      upsertDownloadEventStatement({ id: req.action, galleryId: gallery.id, visitorId, kind: req.kind, size: req.size, setId: req.kind === 'set' ? req.setId : null, now: at, page: plan.page, guard }),
      ...(req.kind === 'single' ? [upsertPhotoDownloadsStatement({ now: at, page: plan.page, guard })] : []),
    ];
    let results: { rows: Record<string, unknown>[] }[];
    try {
      results = await deps.db.batch<Record<string, unknown>>([...rules.map((r) => hitRateLimitStatement(r.bucket, windowStart)), plan.read, ...writes]);
    } catch {
      throw new Unavailable();
    }
    const over = rules.some((rule, i) => Number(results[i]?.rows[0]?.count ?? 0) > rule.limit);
    if (over) {
      const retryAfter = Math.max(1, Math.ceil((Date.parse(windowStart) + windowSeconds * 1000 - now.getTime()) / 1000));
      return json(
        429,
        { error: 'Too many requests', errorCode: 'RATE_LIMITED', details: { message: 'Too many downloads. Try again later.', retryAfterSeconds: retryAfter } },
        deps,
        { 'Retry-After': String(retryAfter) },
      );
    }

    const rows = (results[rules.length]?.rows ?? []) as DownloadPhotoRow[];
    const urls = blobUrls({ media, isDevelopment: deps.config.isDevelopment });
    const files = await Promise.all(
      rows.slice(0, DOWNLOAD_BATCH).map(async (photo): Promise<DownloadFile> => {
        const name = downloadFileName({ filename: photo.filename, ext: photo.ext }, req.size);
        return {
          photoId: photo.id,
          setId: photo.set_id,
          name,
          bytes: req.size === 'full' ? photo.original_bytes : null,
          url: await fileUrl(urls, gallery, photo, req.size, name),
        };
      }),
    );
    return json(200, { data: { files, next: nextCursor(plan, rows) } satisfies DownloadAnswer }, deps);
  } catch (caught) {
    logger.error({ event: 'gallery_download_unavailable', kind: caught instanceof Unavailable ? 'd1' : 'other' });
    return error(503, 'GALLERY_UNAVAILABLE', 'The gallery is not available right now.', deps);
  }
}
