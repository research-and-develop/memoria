'use client';

import { useId, useState } from 'react';

import { Button } from '@repo/ui/button';
import { twMerge } from '@repo/ui/cn';
import { DateText } from '@repo/ui/date';
import { Textarea } from '@repo/ui/input';
import { Caption, Text } from '@repo/ui/typography';

/** A note as a thread shows it (the visitor's `NoteView`, the studio's `StudioNote`). */
export type ThreadNote = { id: string; author: 'visitor' | 'studio'; body: string; createdAt: string };

/** The longest note (= `ck_photo_comments_body`, `NOTE_BODY_MAX`). */
export const THREAD_NOTE_MAX = 1000;

/**
 * One thread on a photo (plan p07 D7.14): a visitor's notes and the studio's replies, oldest first,
 * and a box to write the next one. Prop-driven, so the client gallery and the studio's drawer share
 * it: the notes come in, `onSend` goes out (it resolves to an error message, or null once sent, and
 * the owner adds the note to `notes`). Every body is rendered as text, never HTML. `you` is the side
 * the viewer is on: their own notes sit on the right. Without `onSend` there is no box.
 */
export function NotesThread({
  notes,
  you,
  names,
  onSend,
  onDelete,
  sendLabel = 'Send',
  placeholder,
  className,
}: {
  notes: readonly ThreadNote[];
  you: ThreadNote['author'];
  /** How each side is named above its notes (e.g. "You", "Maria", the studio's name). */
  names: Record<ThreadNote['author'], string>;
  onSend?: (body: string) => Promise<string | null>;
  /** The studio's delete (any note); absent for a visitor. */
  onDelete?: (note: ThreadNote) => void;
  sendLabel?: string;
  placeholder?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const boxId = useId();
  const errorId = `${boxId}-error`;
  const blank = draft.trim() === '';

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!onSend || blank || sending) return;
    setSending(true);
    const failed = await onSend(draft.trim());
    setSending(false);
    setError(failed);
    if (!failed) setDraft('');
  }

  return (
    <div className={twMerge('flex flex-col gap-3', className)}>
      {notes.length > 0 ? (
        <ol className="flex flex-col gap-2">
          {notes.map((note) => {
            const mine = note.author === you;
            return (
              <li key={note.id} className={twMerge('flex max-w-[85%] flex-col gap-1', mine ? 'items-end self-end' : 'items-start self-start')}>
                <Caption className="flex items-center gap-2">
                  <span>{names[note.author]}</span>
                  <DateText value={note.createdAt} style="dayTime" withTitle />
                </Caption>
                <Text as="p" size="body-sm" className={twMerge('whitespace-pre-wrap break-words rounded-control px-3 py-2', mine ? 'bg-wash' : 'border border-line bg-surface')}>
                  {note.body}
                </Text>
                {onDelete ? (
                  <Button variant="ghost" size="sm" aria-label="Delete this note" className="-mx-2 h-7 px-2 text-caption" onClick={() => onDelete(note)}>
                    Delete
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
      {onSend ? (
        <form onSubmit={(e) => void send(e)} className="flex flex-col gap-2">
          <label htmlFor={boxId} className="sr-only">
            {placeholder ?? 'Write a note'}
          </label>
          <Textarea
            id={boxId}
            rows={3}
            value={draft}
            maxLength={THREAD_NOTE_MAX}
            placeholder={placeholder}
            disabled={sending}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="flex items-center justify-between gap-3">
            {error ? (
              <Text as="p" size="body-sm" tone="danger" id={errorId} role="alert">
                {error}
              </Text>
            ) : (
              <Caption aria-hidden="true">{draft.length > THREAD_NOTE_MAX - 100 ? `${THREAD_NOTE_MAX - draft.length} characters left` : ''}</Caption>
            )}
            <Button type="submit" size="sm" disabled={blank} loading={sending}>
              {sendLabel}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
