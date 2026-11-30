import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';
import { logger } from '@repo/logger';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { replyToVisitor } from '@/lib/proofing/admin';
import { parseReplyInput } from '@/lib/proofing/parseNoteInput';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/** The studio answers in a visitor's thread on a photo (plan p07 D7.14). Audited and logged with ids only. */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isUuid(id)) return notFoundError();
    const parsed = parseReplyInput(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const note = await replyToVisitor(id, parsed.value, new Date());
    logger.info({ event: 'proofing_note_answered', galleryId: id, photoId: parsed.value.photoId, visitorId: parsed.value.visitorId, noteId: note.id });
    return noStore(NextResponse.json({ data: note }, { status: 201 }));
  },
  { route: 'POST /api/admin/galleries/[id]/notes' },
);
