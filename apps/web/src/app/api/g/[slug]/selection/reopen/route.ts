import { NextResponse, type NextRequest } from 'next/server';

import { jsonError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';

import { reopenSelection } from '@/lib/proofing/selection';
import { requireVisitor } from '@/lib/proofing/visitorRequest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

/** *Make a change* (plan p07 D7.9): unlocks the submitted selection; no email. An open one answers its state. */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug } = await params;
    const check = await requireVisitor(req, slug, 'selection');
    if (!check.ok) return check.response;
    const state = await reopenSelection({ galleryId: check.visitor.gallery.id, visitorId: check.visitor.visitorId, now: new Date() });
    const res = state ? NextResponse.json({ data: state }) : jsonError(401, { error: 'Tell us who you are first.', errorCode: 'NOT_IDENTIFIED' });
    res.headers.set('Cache-Control', 'no-store');
    return res;
  },
  { route: 'POST /api/g/[slug]/selection/reopen' },
);
