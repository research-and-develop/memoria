import { NextResponse, type NextRequest } from 'next/server';

import { notFoundError, tooManyRequestsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { STALE_RATE_RULE } from '@/lib/galleries/parseRevisionInput';
import { staleRevisions } from '@/lib/galleries/revisions';
import { hitRateLimits } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/** The photos made with another profile than the gallery's (plan p05 M5, D5.30): `{ profileId, photoIds }`. */
export const GET = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const limit = await hitRateLimits([STALE_RATE_RULE]);
    if (limit.limited) return noStore(tooManyRequestsError(limit.retryAfterSeconds, 'Too many requests in an hour. Try again later.'));
    return noStore(NextResponse.json({ data: await staleRevisions(id) }));
  },
  { route: 'GET /api/admin/galleries/[id]/revisions/stale' },
);
