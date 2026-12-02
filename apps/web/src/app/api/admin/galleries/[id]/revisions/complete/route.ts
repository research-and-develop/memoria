import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';
import { logger } from '@repo/logger';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { parseRevisionCompleteInput } from '@/lib/galleries/parseRevisionInput';
import { completeRevisions } from '@/lib/galleries/revisions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * Complete up to 8 revisions (plan p05 M5, D5.27): each one's new objects are checked with `head()`,
 * then the good ones are swapped in one batch, the old objects retired for an hour. `{ done, failed }`.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const parsed = parseRevisionCompleteInput(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const result = await completeRevisions(id, parsed.value.photos);
    logger.info({ event: 'revisions_completed', galleryId: id, done: result.done.length, failed: result.failed.length });
    return noStore(NextResponse.json({ data: result }));
  },
  { route: 'POST /api/admin/galleries/[id]/revisions/complete' },
);
