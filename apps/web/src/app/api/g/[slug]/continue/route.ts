import { NextResponse, type NextRequest } from 'next/server';

import { withErrorHandling } from '@repo/api/withErrorHandling';
import { logger } from '@repo/logger';

import { CONTINUE_TTL_SECONDS, signContinueToken } from '@/lib/edge/gallery/access';
import { requireVisitor } from '@/lib/proofing/visitorRequest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

/**
 * *Continue on another device* (plan p07 D7.16): `requireVisitor` (same-origin, the `mp_` cookie, `mg_`,
 * 10 links an hour; a gallery with hearts or downloads open) → a link `/g/<slug>?continue=<token>` that
 * sets this visitor's `mp_` on the device that opens it, for 7 days. Nothing is written: the token is a
 * MAC (not revocable within its 7 days, as the dialog says). The link never bypasses the gallery's
 * password: `worker.ts` honours it only once the gallery opens.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug } = await params;
    const check = await requireVisitor(req, slug, 'continue', 'any');
    if (!check.ok) return check.response;
    const { gallery, visitorId, keys } = check.visitor;
    const now = new Date();
    const token = await signContinueToken(keys.proof, { galleryId: gallery.id, visitorId, now });
    const url = new URL(`/g/${gallery.slug}`, req.url);
    url.searchParams.set('continue', token);
    logger.info({ event: 'proofing_continue_link', galleryId: gallery.id, visitorId });
    const res = NextResponse.json({ data: { url: url.toString(), expiresAt: new Date(now.getTime() + CONTINUE_TTL_SECONDS * 1000).toISOString() } });
    res.headers.set('Cache-Control', 'no-store');
    return res;
  },
  { route: 'POST /api/g/[slug]/continue' },
);
