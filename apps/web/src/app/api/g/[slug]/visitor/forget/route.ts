import { NextResponse, type NextRequest } from 'next/server';

import { forbiddenError, notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';

import { getGalleryBySlug } from '@/lib/db/queries/galleries';
import { proofCookieName, setCookieHeader } from '@/lib/edge/gallery/access';
import { isSlug } from '@/lib/galleries/slug';
import { isSameOrigin, isSecureRequest } from '@/lib/security/request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

/**
 * *Not you?* (plan p07 D7.4): clears this gallery's `mp_` cookie (`Max-Age=0`). It writes nothing to D1
 * and needs no valid cookie (an expired or foreign one must still be clearable), so it is exempt from
 * `requireVisitor` (guard `visitor-routes-require-visitor`); same-origin still applies. The visitor's
 * row and selection stay for the studio.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    if (!isSameOrigin(req)) return forbiddenError({ reason: 'cross_origin' });
    const { slug } = await params;
    if (!isSlug(slug)) return notFoundError();
    const gallery = await getGalleryBySlug(slug);
    if (!gallery) return notFoundError();
    const res = NextResponse.json({ data: { ok: true } });
    res.headers.set('Cache-Control', 'no-store');
    res.headers.append('Set-Cookie', setCookieHeader(proofCookieName(gallery.id), '', { maxAge: 0, secure: isSecureRequest(req.headers, req.url) }));
    return res;
  },
  { route: 'POST /api/g/[slug]/visitor/forget' },
);
