import 'server-only';

import { batch, type Options } from '@repo/db/client';
import { logger } from '@repo/logger';

import { getSelection, reopenSelectionStatement, submitSelectionStatement, type SelectionRow } from '@/lib/db/queries/favorite_lists';
import { getVisitor } from '@/lib/db/queries/visitors';
import { emailJobStatement } from '@/lib/email/job';
import type { VisitorIdentify } from '@/lib/galleries/gallerySettings';
import { nudgeRelay } from '@/lib/jobs/enqueue';
import { isMailConfigured } from '@/lib/settings/mail';

import { identityComplete } from './parseVisitorInput';
import type { VisitorState } from './state';

/**
 * Submit and reopen (plan p07 D7.9), after `requireVisitor`. A submit is ONE batch: the favourites list
 * locks only while open and not empty (`submitSelectionStatement`), and the `proofing.submitted` job
 * (D7.13, to the account email, only when mail is configured) is written only when that changed a row.
 * Reopen unlocks and sends nothing; the next submit emails again.
 */
export const NOTE_MAX = 1000;

export type SelectionState = { selection: VisitorState['selection']; count: number };

export type SubmitOutcome =
  | { kind: 'submitted'; state: SelectionState }
  | { kind: 'already'; state: SelectionState }
  | { kind: 'empty' }
  | { kind: 'identity' }
  | { kind: 'gone' };

const INVISIBLE_BUT_NEWLINE = /[\p{Cf}]|(?![\n\t])\p{Cc}/gu;

/** The note sent with a submit: NFC, no control or bidi character (line breaks kept), trimmed, ≤ 1000; empty → null. */
export function parseNote(raw: unknown): { ok: true; value: string | null } | { ok: false; message: string } {
  const body = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  if (body.note === undefined || body.note === null) return { ok: true, value: null };
  if (typeof body.note !== 'string') return { ok: false, message: 'The note could not be read.' };
  const note = body.note.normalize('NFC').replace(/\r\n?/g, '\n').replace(INVISIBLE_BUT_NEWLINE, '').trim();
  if ([...note].length > NOTE_MAX) return { ok: false, message: `Keep the note to ${NOTE_MAX} characters.` };
  return { ok: true, value: note || null };
}

export function selectionState(row: SelectionRow): SelectionState {
  return {
    selection: { submittedAt: row.submitted_at, reopenedAt: row.reopened_at, submitCount: row.submit_count, note: row.note },
    count: row.visible,
  };
}

export async function submitSelection(
  input: { galleryId: string; visitorId: string; identify: VisitorIdentify; note: string | null; now: Date },
  opts?: Options,
): Promise<SubmitOutcome> {
  const key = { visitorId: input.visitorId, galleryId: input.galleryId };
  const [visitor, before] = await Promise.all([getVisitor({ id: input.visitorId, galleryId: input.galleryId }, opts), getSelection(key, opts)]);
  if (!visitor || !before) return { kind: 'gone' };
  // D7.23: submit re-checks what the gallery now asks (hearts do not).
  if (!identityComplete(visitor, input.identify)) return { kind: 'identity' };
  if (before.submitted_at !== null) return { kind: 'already', state: selectionState(before) };
  if (before.visible === 0) return { kind: 'empty' };

  const now = input.now.toISOString();
  const mail = await isMailConfigured(opts);
  const job = mail
    ? emailJobStatement({
        template: 'proofing.submitted',
        to: { account: true },
        params: { galleryId: input.galleryId, listId: before.id },
        now: input.now,
        when: { sql: 'changes() > 0', params: [] },
      }).statement
    : null;
  const [update] = await batch([submitSelectionStatement({ ...key, note: input.note, now }), ...(job ? [job] : [])], opts);
  const after = await getSelection(key, opts);
  if (!after) return { kind: 'gone' };
  if ((update?.changes ?? 0) === 0) {
    // Between the read and the batch: submitted in another tab, or the last visible photo hidden.
    return after.submitted_at !== null ? { kind: 'already', state: selectionState(after) } : { kind: 'empty' };
  }
  if (job) nudgeRelay();
  logger.info({ event: 'proofing_selection_submitted', galleryId: input.galleryId, visitorId: input.visitorId, mailed: job !== null });
  return { kind: 'submitted', state: selectionState(after) };
}

export async function reopenSelection(input: { galleryId: string; visitorId: string; now: Date }, opts?: Options): Promise<SelectionState | null> {
  const key = { visitorId: input.visitorId, galleryId: input.galleryId };
  const [update] = await batch([reopenSelectionStatement({ ...key, now: input.now.toISOString() })], opts);
  const after = await getSelection(key, opts);
  if (!after) return null;
  if ((update?.changes ?? 0) > 0) logger.info({ event: 'proofing_selection_reopened', galleryId: input.galleryId, visitorId: input.visitorId });
  return selectionState(after);
}
