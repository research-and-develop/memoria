'use client';

import { useEffect, useState } from 'react';

import { Button } from '@repo/ui/button';
import { Caption, Heading, Text } from '@repo/ui/typography';

import { useProofing, useProofingStore } from './context';
import { NotesThread, type ThreadNote } from './NotesThread';

type Thread = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; notes: ThreadNote[] };

/**
 * The lightbox's notes (plan p07 T7.9, D7.14): the visitor's private thread with the studio on the
 * photo shown, loaded when the panel opens and on every photo it follows. Someone not yet identified
 * is asked first (the identify dialog); nothing renders when the gallery takes no notes.
 */
export function NotesPanel({ photoId, studioName }: { photoId: string; studioName: string }) {
  const store = useProofingStore();
  const state = useProofing();
  const canWrite = store !== null && state !== null && store.canWriteNotes();
  const [thread, setThread] = useState<Thread>({ state: 'loading' });

  useEffect(() => {
    if (!store || !canWrite) return;
    let live = true;
    setThread({ state: 'loading' });
    void store.loadThread(photoId).then((result) => {
      if (live) setThread(result.ok ? { state: 'ready', notes: result.value } : { state: 'error', message: result.message });
    });
    return () => {
      live = false;
    };
  }, [store, canWrite, photoId]);

  if (!store || !state || !store.notesShown) return null;

  async function send(body: string): Promise<string | null> {
    if (!store) return null;
    const result = await store.addNote(photoId, body);
    if (!result.ok) return result.message;
    setThread((current) => ({ state: 'ready', notes: [...(current.state === 'ready' ? current.notes : []), result.value] }));
    return null;
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <Heading level={2} size="title-sm">
          Notes to {studioName}
        </Heading>
        <Caption>Only you and {studioName} see them.</Caption>
      </div>
      {!canWrite ? (
        <div className="flex flex-col items-start gap-2">
          <Text as="p" size="body-sm">
            Tell {studioName} who you are to write about this photo.
          </Text>
          <Button variant="secondary" size="sm" onClick={() => store.askIdentify()}>
            Write a note
          </Button>
        </div>
      ) : thread.state === 'loading' ? (
        <Caption>Loading…</Caption>
      ) : thread.state === 'error' ? (
        <Text as="p" size="body-sm" tone="danger" role="alert">
          {thread.message}
        </Text>
      ) : (
        <NotesThread
          key={photoId}
          notes={thread.notes}
          you="visitor"
          names={{ visitor: 'You', studio: studioName }}
          onSend={send}
          placeholder={`Write to ${studioName} about this photo`}
        />
      )}
    </div>
  );
}
