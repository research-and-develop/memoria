import { NextResponse, type NextRequest } from 'next/server';

import { notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { photoProofing } from '@/lib/proofing/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; photoId: string }> };

/** One photo's drawer (plan p07 D7.14, D7.19): who hearted it or wrote on it, and each thread. */
export const GET = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id, photoId } = await params;
    if (!isUuid(id) || !isUuid(photoId)) return notFoundError();
    return noStore(NextResponse.json({ data: await photoProofing(id, photoId) }));
  },
  { route: 'GET /api/admin/galleries/[id]/photos/[photoId]/proofing' },
);
