import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, tooManyRequestsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';
import { logger } from '@repo/logger';

import { galleryNotesRule } from '@/lib/proofing/limits';
import { addVisitorNote, visitorThread } from '@/lib/proofing/notes';
import { parseNoteInput } from '@/lib/proofing/parseNoteInput';
import { requireVisitor } from '@/lib/proofing/visitorRequest';
import { hitRateLimits } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

const noStore = <T extends Response>(res: T): T => {
  res.headers.set('Cache-Control', 'no-store');
  return res;
};

/** This visitor's thread on one photo (plan p07 D7.14): their notes and the studio's replies, ≤ 100, oldest first. */
export const GET = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug } = await params;
    const check = await requireVisitor(req, slug, 'threads');
    if (!check.ok) return check.response;
    const photoId = req.nextUrl.searchParams.get('photo_id');
    if (!isUuid(photoId)) return noStore(invalidParamsError('Choose a photo.', 'photo_id'));
    return noStore(NextResponse.json({ data: await visitorThread(check.visitor, photoId) }));
  },
  { route: 'GET /api/g/[slug]/notes' },
);

/**
 * Leave a note (D7.14): `requireVisitor` (its `notes` rule: 30 per 10 minutes) → the body → the gallery's
 * 1,000 a day → the note and the studio's hourly digest in one batch. Logs carry ids only, never the text.
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug } = await params;
    const check = await requireVisitor(req, slug, 'notes');
    if (!check.ok) return check.response;
    const parsed = parseNoteInput(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const now = new Date();
    const limited = await hitRateLimits([galleryNotesRule(check.visitor.gallery.id)], { now });
    if (limited.limited) return noStore(tooManyRequestsError(limited.retryAfterSeconds, 'This gallery has had many notes today. Try again tomorrow.'));
    const note = await addVisitorNote(check.visitor, parsed.value, now);
    logger.info({ event: 'proofing_note_added', galleryId: check.visitor.gallery.id, visitorId: check.visitor.visitorId, photoId: parsed.value.photoId, noteId: note.id });
    return noStore(NextResponse.json({ data: note }, { status: 201 }));
  },
  { route: 'POST /api/g/[slug]/notes' },
);
