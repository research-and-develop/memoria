import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError, tooManyRequestsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { MATCH_RATE_RULE, parseMatchInput } from '@/lib/galleries/parseRevisionInput';
import { matchGalleryEdits } from '@/lib/galleries/revisions';
import { hitRateLimits } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * Which photo each edited file replaces (plan p05 T5.12): per name its photo, or the candidates sharing
 * its key, or nothing. One read of the gallery's ready photos; nothing is written.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const parsed = parseMatchInput(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const limit = await hitRateLimits([MATCH_RATE_RULE]);
    if (limit.limited) return noStore(tooManyRequestsError(limit.retryAfterSeconds, 'Too many matches in an hour. Try again later.'));
    return noStore(NextResponse.json({ data: await matchGalleryEdits(id, parsed.value.names) }));
  },
  { route: 'POST /api/admin/galleries/[id]/revisions/match' },
);
