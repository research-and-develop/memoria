import 'server-only';

import type { NextRequest } from 'next/server';

import { forbiddenError, jsonError, notFoundError, tooManyRequestsError } from '@repo/api/responses';
import { AppError } from '@repo/core/error';
import { logger } from '@repo/logger';
import { getPlatform } from '@repo/platform/current';

import { getGalleryBySlug } from '@/lib/db/queries/galleries';
import type { GalleryRow } from '@/lib/db/queries/galleries/types';
import { accessCookieName, proofCookieName, verifyAccessCookie, verifyProofCookie, type GalleryKeys } from '@/lib/edge/gallery/access';
import { galleryKeysFor } from '@/lib/edge/gallery/config';
import { parseGallerySettings, type GallerySettings } from '@/lib/galleries/gallerySettings';
import { isSlug } from '@/lib/galleries/slug';
import { hitRateLimits } from '@/lib/security/rateLimit';
import { isSameOrigin, readCookie } from '@/lib/security/request';

import { featureOpen, type VisitorFeature } from './gate';
import { visitorRule, type VisitorAction } from './limits';

/**
 * What every visitor proofing route runs FIRST (plan p07 D7.5; guard `visitor-routes-require-visitor`).
 * Visitor writes skip Turnstile: the signed `mp_` cookie that only the Turnstile-checked identify route
 * mints authenticates them. In this order, nothing written until all checks pass:
 *
 * same-origin (403) → the gallery by slug: published, with the route's `feature` open (proofing, downloads
 * or either, p09 D9.4; else 404) → the `mp_` cookie's MAC for
 * THIS gallery (401 `NOT_IDENTIFIED`; the MAC binds the full gallery id, so the gallery is read first) →
 * a password gallery's `mg_` cookie (401 `GALLERY_LOCKED`) → the per-visitor rate rule (429, counted).
 *
 * The route's own write still requires the visitor's row and list of THIS gallery in its SQL.
 */
export type VisitorContext = { gallery: GalleryRow; settings: GallerySettings; visitorId: string; keys: GalleryKeys };
export type VisitorCheck = { ok: true; visitor: VisitorContext } | { ok: false; response: Response };

const noStore = (res: Response): Response => {
  res.headers.set('Cache-Control', 'no-store');
  return res;
};
const refuse = (res: Response): VisitorCheck => ({ ok: false, response: noStore(res) });

export async function requireVisitor(
  req: NextRequest,
  slug: string,
  action: VisitorAction = 'selection',
  feature: VisitorFeature = 'proofing',
): Promise<VisitorCheck> {
  if (!isSameOrigin(req)) return refuse(forbiddenError({ reason: 'cross_origin' }));
  if (!isSlug(slug)) return refuse(notFoundError());
  const config = getPlatform().config();
  const now = new Date();

  const gallery = await getGalleryBySlug(slug);
  if (!gallery || gallery.status !== 'published') return refuse(notFoundError());
  const settings = parseGallerySettings(gallery.settings).value;
  if (!featureOpen(settings, gallery.purpose, feature)) return refuse(notFoundError());

  const keys = await galleryKeysFor(config.settingsKey);
  if (!keys) {
    logger.error({ event: 'gallery_key_missing' });
    throw new AppError('Gallery keys are not configured', 'GALLERY_UNAVAILABLE', { status: 503, message: 'The gallery is not available right now.' });
  }
  const visitorId = await verifyProofCookie(keys.proof, readCookie(req.headers, proofCookieName(gallery.id)), { galleryId: gallery.id });
  if (!visitorId) return refuse(jsonError(401, { error: 'Tell us who you are first.', errorCode: 'NOT_IDENTIFIED' }));

  if (gallery.access === 'password') {
    const access = readCookie(req.headers, accessCookieName(gallery.id));
    if (!(await verifyAccessCookie(keys.access, access, { galleryId: gallery.id, passwordVersion: gallery.password_version, now }))) {
      return refuse(jsonError(401, { error: 'Enter the gallery password.', errorCode: 'GALLERY_LOCKED' }));
    }
  }

  const limited = await hitRateLimits([visitorRule(action, visitorId)], { now });
  if (limited.limited) return refuse(tooManyRequestsError(limited.retryAfterSeconds, 'Too many changes. Try again in a few minutes.'));

  return { ok: true, visitor: { gallery, settings, visitorId, keys } };
}
