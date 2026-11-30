import { NextResponse, type NextRequest } from 'next/server';

import { notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { markPhotoNotesRead } from '@/lib/proofing/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; photoId: string }> };

/** Opening a photo's drawer marks its visitor notes read (plan p07 D7.14): `{ marked }` = how many were unread. */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id, photoId } = await params;
    if (!isUuid(id) || !isUuid(photoId)) return notFoundError();
    return noStore(NextResponse.json({ data: { marked: await markPhotoNotesRead(id, photoId, new Date()) } }));
  },
  { route: 'POST /api/admin/galleries/[id]/photos/[photoId]/proofing/read' },
);
