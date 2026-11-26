import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';
import { logger } from '@repo/logger';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { splitSet } from '@/lib/galleries/manager';
import { parseSplit } from '@/lib/galleries/parseManagerInput';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * Split a set by capture time (plan p05 T5.11): the upload panel's suggestion, confirmed. One batch;
 * `{ data: { sets: [{ id, name }] } }` (201), or 409 `SPLIT_STALE` / `TOO_MANY_SETS` with nothing written.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const parsed = parseSplit(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const sets = await splitSet(id, parsed.value);
    logger.info({ event: 'set_split', galleryId: id, sets: sets.length });
    return noStore(NextResponse.json({ data: { sets } }, { status: 201 }));
  },
  { route: 'POST /api/admin/galleries/[id]/sets/split' },
);
