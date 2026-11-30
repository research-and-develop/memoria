import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, jsonError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';

import { parseNote, submitSelection } from '@/lib/proofing/selection';
import { requireVisitor } from '@/lib/proofing/visitorRequest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

const noStore = <T extends Response>(res: T): T => {
  res.headers.set('Cache-Control', 'no-store');
  return res;
};

/**
 * Submit the selection (plan p07 D7.9): `requireVisitor` (D7.5) → the note (≤ 1000) → what the gallery
 * asks (D7.23: 409 `IDENTITY_REQUIRED`) → one batch: the lock and, when it changed a row, the
 * `proofing.submitted` email to the studio. Empty → 400 `EMPTY_SELECTION`; already submitted → 200
 * with the state (a retry is harmless).
 */
export const POST = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const { slug } = await params;
    const check = await requireVisitor(req, slug, 'selection');
    if (!check.ok) return check.response;
    const { gallery, settings, visitorId } = check.visitor;
    const note = parseNote(await req.json().catch(() => ({})));
    if (!note.ok) return invalidParamsError(note.message, 'note');

    const outcome = await submitSelection({ galleryId: gallery.id, visitorId, identify: settings.identify, note: note.value, now: new Date() });
    switch (outcome.kind) {
      case 'gone':
        return noStore(jsonError(401, { error: 'Tell us who you are first.', errorCode: 'NOT_IDENTIFIED' }));
      case 'identity':
        return noStore(jsonError(409, { error: 'Tell us who you are first.', errorCode: 'IDENTITY_REQUIRED', details: { message: 'Tell us who you are first.' } }));
      case 'empty':
        return noStore(jsonError(400, { error: 'Nothing to submit', errorCode: 'EMPTY_SELECTION', details: { message: 'Choose at least one photo first.' } }));
      default:
        return noStore(NextResponse.json({ data: outcome.state }));
    }
  },
  { route: 'POST /api/g/[slug]/selection/submit' },
);
