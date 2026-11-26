import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';
import { logger } from '@repo/logger';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { dropPhotos } from '@/lib/galleries/manager';
import { parseDrop } from '@/lib/galleries/parseManagerInput';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * A drop in the grid (plan p05 T5.13): `{ setId, ids, after, before }` → `{ data: { switched } }`
 * (`switched`: the gallery was in Filename or Capture-time order and is now Custom). 409 `ORDER_STALE`
 * when the screen was out of date.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const parsed = parseDrop(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const { switched } = await dropPhotos(id, parsed.value);
    logger.info({ event: 'photos_order', galleryId: id, count: parsed.value.ids.length, switched });
    return noStore(NextResponse.json({ data: { switched } }));
  },
  { route: 'POST /api/admin/galleries/[id]/photos/order' },
);
