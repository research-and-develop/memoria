import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError, tooManyRequestsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';
import { logger } from '@repo/logger';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { parseRevisionInput, REVISION_RATE_RULE } from '@/lib/galleries/parseRevisionInput';
import { registerRevisions } from '@/lib/galleries/revisions';
import { hitRateLimits } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * Register up to 10 revisions of one kind (plan p05 M5, D5.27): a replace (an edited file: three
 * presigned PUTs) or a reprocess (new derivatives: two). Per photo `new`, `resume`, `unchanged`,
 * `duplicate`, `stale` or `gone`; the photo itself changes only when the revision completes.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const parsed = parseRevisionInput(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const limit = await hitRateLimits([REVISION_RATE_RULE]);
    if (limit.limited) return noStore(tooManyRequestsError(limit.retryAfterSeconds, 'Too many photos in an hour. Try again later.'));
    const photos = await registerRevisions(id, parsed.value);
    const count = (status: string) => photos.filter((p) => p.status === status).length;
    logger.info({ event: 'revisions_registered', galleryId: id, kind: parsed.value.kind, new: count('new'), resume: count('resume'), skipped: photos.length - count('new') - count('resume') });
    return noStore(NextResponse.json({ data: photos }));
  },
  { route: 'POST /api/admin/galleries/[id]/revisions' },
);
