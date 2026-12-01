import { NextResponse, type NextRequest } from 'next/server';

import { forbiddenError, invalidParamsError, jsonError, notFoundError, tooManyRequestsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { AppError } from '@repo/core/error';
import { logger } from '@repo/logger';
import { getPlatform } from '@repo/platform/current';

import { getGalleryBySlug } from '@/lib/db/queries/galleries';
import { VISITORS_PER_GALLERY_DAY, countVisitorsSince, getVisitor } from '@/lib/db/queries/visitors';
import {
  PROOF_TTL_SECONDS,
  VISITOR_COOKIE,
  accessCookieName,
  proofCookieName,
  setCookieHeader,
  signProofCookie,
  verifyAccessCookie,
  verifyVisitorCookie,
} from '@/lib/edge/gallery/access';
import { galleryKeysFor } from '@/lib/edge/gallery/config';
import { parseGallerySettings } from '@/lib/galleries/gallerySettings';
import { featureOpen } from '@/lib/proofing/gate';
import { isSlug } from '@/lib/galleries/slug';
import { IDENTIFY_IP_RULE, createVisitor, newVisitorState, updateVisitorIdentity } from '@/lib/proofing/identify';
import { parseVisitorIdentity, parseVisitorInput, type ParseVisitorResult } from '@/lib/proofing/parseVisitorInput';
import { requireVisitor } from '@/lib/proofing/visitorRequest';
import { hitRateLimits, ipKey } from '@/lib/security/rateLimit';
import { clientIp, isSameOrigin, isSecureRequest, readCookie } from '@/lib/security/request';
import { verifyTurnstile } from '@/lib/turnstile/verify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

const noStore = <T extends Response>(res: T): T => {
  res.headers.set('Cache-Control', 'no-store');
  return res;
};

function parseError(parsed: Extract<ParseVisitorResult<unknown>, { ok: false }>): Response {
  return parsed.code === 'INVALID_EMAIL'
    ? jsonError(400, { error: 'Invalid email address', errorCode: 'INVALID_EMAIL', details: { message: parsed.message, field: parsed.field } })
    : invalidParamsError(parsed.message, parsed.field);
}

/**
 * Who you are (plan p07 D7.3, D7.23): a public write, the only one that mints the `mp_` cookie, so in
 * this order: same-origin → the per-IP counter (20 an hour, counted before Turnstile: junk costs no
 * `siteverify`) → the gallery (published, hearts or downloads open, p09 D9.4; else 404: a draft opened by a preview link creates
 * no visitor) → the body, by what the gallery asks (`settings.identify`) → Turnstile (`gallery-proof`) →
 * a password gallery's `mg_` (401 `GALLERY_LOCKED`) → the gallery's daily cap (500 → 429) → ONE batch:
 * the visitor (with the `mv` id when that cookie is valid) and its favourites and rejected lists → the
 * `mp_` cookie (1 year) and the visitor's state. The gallery is read before the parse because what is
 * asked is its setting. Logs carry ids, never a name or an address (D7.22).
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    if (!isSameOrigin(req)) return forbiddenError({ reason: 'cross_origin' });
    const config = getPlatform().config();
    const ip = clientIp(req);
    const now = new Date();
    const key = await ipKey(ip, config.hashSalt, now);
    const counted = await hitRateLimits([IDENTIFY_IP_RULE(key)], { now });
    if (counted.limited) return noStore(tooManyRequestsError(counted.retryAfterSeconds, 'Too many tries. Try again later.'));

    const { slug } = await params;
    if (!isSlug(slug)) return notFoundError();
    const gallery = await getGalleryBySlug(slug);
    if (!gallery || gallery.status !== 'published') return notFoundError();
    const settings = parseGallerySettings(gallery.settings).value;
    // Hearts or downloads (p09 D9.4): one identity per gallery and browser serves both.
    if (!featureOpen(settings, gallery.purpose, 'any')) return notFoundError();

    const parsed = parseVisitorInput(await req.json().catch(() => ({})), settings.identify);
    if (!parsed.ok) return parseError(parsed);

    const turnstile = await verifyTurnstile({
      token: parsed.value.turnstileToken,
      secret: config.turnstile.secretKey,
      action: 'gallery-proof',
      remoteIp: ip,
      hostname: new URL(req.url).hostname,
    });
    if (!turnstile.ok) {
      return jsonError(403, {
        error: 'Turnstile failed',
        errorCode: 'TURNSTILE_FAILED',
        details: { message: 'The security check failed. Please try again.', reason: turnstile.reason },
      });
    }

    const keys = await galleryKeysFor(config.settingsKey);
    if (!keys) {
      logger.error({ event: 'gallery_key_missing' });
      throw new AppError('Gallery keys are not configured', 'GALLERY_UNAVAILABLE', { status: 503, message: 'The gallery is not available right now.' });
    }
    if (gallery.access === 'password') {
      const access = readCookie(req.headers, accessCookieName(gallery.id));
      if (!(await verifyAccessCookie(keys.access, access, { galleryId: gallery.id, passwordVersion: gallery.password_version, now }))) {
        return noStore(jsonError(401, { error: 'Enter the gallery password.', errorCode: 'GALLERY_LOCKED' }));
      }
    }

    const since = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
    if ((await countVisitorsSince({ galleryId: gallery.id, since, cap: VISITORS_PER_GALLERY_DAY })) >= VISITORS_PER_GALLERY_DAY) {
      logger.warn({ event: 'proofing_identify_capped', galleryId: gallery.id });
      return noStore(tooManyRequestsError(3600, 'This gallery is busy. Try again later.'));
    }

    const identity = { name: parsed.value.name, email: parsed.value.email };
    const mvId = await verifyVisitorCookie(keys.visitor, readCookie(req.headers, VISITOR_COOKIE));
    const visitorId = await createVisitor({ galleryId: gallery.id, mvId, identity, now });
    if (!visitorId) return notFoundError();

    const res = noStore(NextResponse.json({ data: { me: newVisitorState(identity) } }));
    const cookie = await signProofCookie(keys.proof, { galleryId: gallery.id, visitorId });
    res.headers.append('Set-Cookie', setCookieHeader(proofCookieName(gallery.id), cookie, { maxAge: PROOF_TTL_SECONDS, secure: isSecureRequest(req.headers, req.url) }));
    logger.info({ event: 'proofing_visitor_identified', galleryId: gallery.id, visitorId });
    return res;
  },
  { route: 'POST /api/g/[slug]/visitor' },
);

/**
 * Asked again (D7.23): the gallery now asks for more than the visitor's row holds (a setting changed
 * after they identified). Authenticated by the `mp_` cookie (`requireVisitor`, D7.5), no Turnstile. A
 * given value replaces the stored one; an empty one keeps it.
 */
export const PATCH = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug } = await params;
    const check = await requireVisitor(req, slug, 'identity', 'any');
    if (!check.ok) return check.response;
    const { gallery, settings, visitorId } = check.visitor;
    const parsed = parseVisitorIdentity(await req.json().catch(() => ({})), settings.identify);
    if (!parsed.ok) return parseError(parsed);
    if (!(await updateVisitorIdentity({ visitorId, galleryId: gallery.id, identity: parsed.value, now: new Date() }))) {
      return noStore(jsonError(401, { error: 'Tell us who you are first.', errorCode: 'NOT_IDENTIFIED' }));
    }
    const row = await getVisitor({ id: visitorId, galleryId: gallery.id });
    return noStore(NextResponse.json({ data: { name: row?.name ?? null, email: row?.email ?? null } }));
  },
  { route: 'PATCH /api/g/[slug]/visitor' },
);
