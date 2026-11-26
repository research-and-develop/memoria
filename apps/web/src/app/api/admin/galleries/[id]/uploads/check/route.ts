import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError, tooManyRequestsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';
import { logger } from '@repo/logger';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { CHECK_RATE_RULE, parseCheckInput } from '@/lib/galleries/parseUploadInput';
import { checkUploads } from '@/lib/galleries/uploads';
import { hitRateLimits } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };


/**
 * Before processing (plan p05 T5.13): which of up to 90 content hashes the gallery already holds,
 * `{ ready, uploading }`. Read-only; the uploader skips the ready files without processing them.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const parsed = parseCheckInput(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const limit = await hitRateLimits([CHECK_RATE_RULE]);
    if (limit.limited) return noStore(tooManyRequestsError(limit.retryAfterSeconds, 'Too many uploads in an hour. Try again later.'));
    const result = await checkUploads(id, parsed.value.sha256);
    logger.info({ event: 'uploads_checked', galleryId: id, files: parsed.value.sha256.length, ready: result.ready.length, uploading: result.uploading.length });
    return noStore(NextResponse.json({ data: result }));
  },
  { route: 'POST /api/admin/galleries/[id]/uploads/check' },
);
