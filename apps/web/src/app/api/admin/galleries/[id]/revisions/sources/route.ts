import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError, tooManyRequestsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';
import { logger } from '@repo/logger';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { parseSourcesInput, SOURCES_RATE_RULE } from '@/lib/galleries/parseRevisionInput';
import { revisionSources } from '@/lib/galleries/revisions';
import { hitRateLimits } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * Presigned GETs of up to 10 originals for 600 s, so the browser can reprocess them (plan p05 M5,
 * D5.30): the one exception to "presigned GETs are for downloads only" (AGENTS.md → Media rules).
 * This gallery's ready photos only; never another route like it.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const parsed = parseSourcesInput(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const limit = await hitRateLimits([SOURCES_RATE_RULE]);
    if (limit.limited) return noStore(tooManyRequestsError(limit.retryAfterSeconds, 'Too many photos in an hour. Try again later.'));
    const sources = await revisionSources(id, parsed.value.photoIds);
    logger.info({ event: 'revision_sources', galleryId: id, count: sources.length });
    return noStore(NextResponse.json({ data: sources }));
  },
  { route: 'POST /api/admin/galleries/[id]/revisions/sources' },
);
