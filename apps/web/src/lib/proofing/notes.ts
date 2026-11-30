import 'server-only';

import { AppError } from '@repo/core/error';
import { batch, type Options, type Statement } from '@repo/db/client';

import { insertVisitorNoteStatement, listThread, NOTES_PER_VISITOR, photoTakesNotes, type PhotoCommentRow } from '@/lib/db/queries/photo_comments';
import { emailJobStatement } from '@/lib/email/job';
import { digestDedupeKey, digestHour } from '@/lib/email/templates/proofingNotes';
import { isMailConfigured } from '@/lib/settings/mail';

import type { NoteInput } from './parseNoteInput';
import type { VisitorContext } from './visitorRequest';

/**
 * A visitor's notes on photos (plan p07 D7.14): their private thread with the studio, per photo. The
 * work of `GET`/`POST /api/g/[slug]/notes` after `requireVisitor`. Notes stay open after a submit.
 */

/** A note as a thread shows it: plain text, rendered as text. */
export type NoteView = { id: string; author: 'visitor' | 'studio'; body: string; createdAt: string };

export const toNoteView = (row: PhotoCommentRow): NoteView => ({ id: row.id, author: row.author, body: row.body, createdAt: row.created_at });

/** The digest waits this long after the hour's first note, for more (D7.13). */
export const DIGEST_DELAY_MS = 15 * 60 * 1000;

function notesOff(): AppError {
  return new AppError('Notes are off', 'NOT_FOUND', { status: 404, message: 'Notes are not open in this gallery.' });
}

/** This visitor's thread on a photo (≤ 100, oldest first). Notes off → 404. */
export async function visitorThread(visitor: VisitorContext, photoId: string, opts?: Options): Promise<NoteView[]> {
  if (!visitor.settings.proofing.notes) throw notesOff();
  return (await listThread({ galleryId: visitor.gallery.id, photoId, visitorId: visitor.visitorId }, opts)).map(toNoteView);
}

/**
 * Leave a note: one batch, the note (only on a ready, visible photo, under 200 per visitor) and, when
 * mail is set up, the hour's digest for the studio (deduped per gallery and UTC hour, 15 minutes later,
 * no nudge: the relay's cron picks it up). A refused note may still leave the digest queued; it then
 * finds no note and ends `NO_NEW_NOTES`.
 */
export async function addVisitorNote(visitor: VisitorContext, input: NoteInput, now: Date, opts?: Options): Promise<NoteView> {
  if (!visitor.settings.proofing.notes) throw notesOff();
  const galleryId = visitor.gallery.id;
  const id = crypto.randomUUID();
  const iso = now.toISOString();
  const statements: Statement[] = [insertVisitorNoteStatement({ id, galleryId, photoId: input.photoId, visitorId: visitor.visitorId, body: input.body, now: iso })];
  if (await isMailConfigured(opts)) {
    const hour = digestHour(now);
    statements.push(
      emailJobStatement({
        template: 'proofing.notes',
        to: { account: true },
        params: { galleryId, hour },
        now,
        dedupeKey: digestDedupeKey(galleryId, hour),
        runAfter: new Date(now.getTime() + DIGEST_DELAY_MS),
      }).statement,
    );
  }
  const [inserted] = await batch(statements, opts);
  if ((inserted?.changes ?? 0) === 0) throw await refusal(galleryId, input.photoId, opts);
  return { id, author: 'visitor', body: input.body, createdAt: iso };
}

/** Why a note was not written: the photo is not a ready, visible one here, else the visitor's 200. */
async function refusal(galleryId: string, photoId: string, opts?: Options): Promise<AppError> {
  if (!(await photoTakesNotes({ galleryId, photoId }, opts))) return new AppError('Photo unavailable', 'PHOTO_UNAVAILABLE', { status: 404, message: 'This photo is no longer in the gallery.' });
  return new AppError('Too many notes', 'NOTES_LIMIT', { status: 409, message: `You have left ${NOTES_PER_VISITOR} notes in this gallery, the most it takes.` });
}
