import { isUuid } from '@repo/core/validation';

/**
 * A note on a photo (plan p07 D7.14): the visitor's (`{ photoId, body }`) and the studio's reply
 * (`{ photoId, visitorId, body }`). Pure. The text is plain: NFC, control/format/bidi characters
 * removed except line breaks, trimmed, 1–1000 characters. It is rendered as text, never HTML.
 */
export const NOTE_BODY_MAX = 1000;

export type NoteInput = { photoId: string; body: string };
export type ReplyInput = NoteInput & { visitorId: string };
export type ParseNoteResult<T> = { ok: true; value: T } | { ok: false; field: string; message: string };

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The text of a note: line breaks kept, every other invisible character dropped; null when invalid. */
export function cleanNoteBody(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const body = value
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\p{Cc}\p{Cf}]/gu, (ch) => (ch === '\n' ? ch : ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // Characters, as SQLite's length() counts them (`ck_photo_comments_body`): an emoji is one.
  const length = [...body].length;
  return length >= 1 && length <= NOTE_BODY_MAX ? body : null;
}

export function parseNoteInput(input: unknown): ParseNoteResult<NoteInput> {
  const body = record(input);
  if (!isUuid(body.photoId)) return { ok: false, field: 'photoId', message: 'Choose a photo.' };
  const text = cleanNoteBody(body.body);
  if (text === null) return { ok: false, field: 'body', message: `Write a note of 1–${NOTE_BODY_MAX} characters.` };
  return { ok: true, value: { photoId: body.photoId, body: text } };
}

export function parseReplyInput(input: unknown): ParseNoteResult<ReplyInput> {
  const parsed = parseNoteInput(input);
  if (!parsed.ok) return parsed;
  const visitorId = record(input).visitorId;
  if (!isUuid(visitorId)) return { ok: false, field: 'visitorId', message: 'Choose whose thread to answer.' };
  return { ok: true, value: { ...parsed.value, visitorId } };
}
