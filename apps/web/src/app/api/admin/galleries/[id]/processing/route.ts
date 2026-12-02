import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError, tooManyRequestsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { parseProcessingInput, PROCESSING_RATE_RULE } from '@/lib/galleries/parseRevisionInput';
import { changeProcessing } from '@/lib/galleries/revisions';
import { hitRateLimits } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * Change the gallery's processing profile (plan p05 M5, open question 19): sizes and the watermark. A
 * new profile id; nothing already made changes, and the Processing card then offers *Reprocess*.
 */
export const PATCH = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const parsed = parseProcessingInput(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const limit = await hitRateLimits([PROCESSING_RATE_RULE]);
    if (limit.limited) return noStore(tooManyRequestsError(limit.retryAfterSeconds, 'Too many changes in an hour. Try again later.'));
    return noStore(NextResponse.json({ data: await changeProcessing(id, parsed.value) }));
  },
  { route: 'PATCH /api/admin/galleries/[id]/processing' },
);
