import { NextResponse, type NextRequest } from 'next/server';

import { notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';
import { logger } from '@repo/logger';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { deleteNote } from '@/lib/proofing/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; noteId: string }> };

/** The studio deletes any note of the gallery (plan p07 D7.14); visitors cannot. */
export const DELETE = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id, noteId } = await params;
    if (!isUuid(id) || !isUuid(noteId)) return notFoundError();
    await deleteNote(id, noteId);
    logger.info({ event: 'proofing_note_deleted', galleryId: id, noteId });
    return noStore(NextResponse.json({ data: {} }));
  },
  { route: 'DELETE /api/admin/galleries/[id]/notes/[noteId]' },
);
