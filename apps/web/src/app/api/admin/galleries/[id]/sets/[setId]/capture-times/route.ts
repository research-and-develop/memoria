import { NextResponse, type NextRequest } from 'next/server';

import { notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { MAX_SPLIT_PHOTOS, setCaptureTimes } from '@/lib/db/queries/photos';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; setId: string }> };

/**
 * A set's capture times for the auto-split suggestion (plan p05 T5.11): the browser groups them
 * (`splitByGaps`) and sends back the groups with `count` and `maxTakenKey` as the split's guard.
 * `{ data: { keys, count, maxTakenKey, tooMany } }`; over 5000 photos no keys are sent (no suggestion).
 */
export const GET = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id, setId } = await params;
    if (!isUuid(id) || !isUuid(setId)) return notFoundError();
    const times = await setCaptureTimes({ galleryId: id, setId });
    const tooMany = times.count > MAX_SPLIT_PHOTOS;
    return noStore(NextResponse.json({ data: { keys: tooMany ? [] : times.keys, count: times.count, maxTakenKey: times.maxTakenKey, tooMany } }));
  },
  { route: 'GET /api/admin/galleries/[id]/sets/[setId]/capture-times' },
);
