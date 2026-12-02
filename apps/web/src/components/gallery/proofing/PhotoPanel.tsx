'use client';

import { ListPicker } from './ListPicker';
import { NotesPanel } from './NotesPanel';
import { RetouchChips } from './RetouchChips';
import type { ProofingStore } from './store';

/**
 * The name of the lightbox's photo panel and its toggle (plan p07 D7.20): what it holds. One part keeps
 * its name; two read "Lists & notes"; all three, "Details" (short enough for a phone's header). Pure.
 */
export function photoPanelLabel(parts: { lists: boolean; retouch: boolean; notes: boolean }): string | null {
  const names = [parts.lists ? 'Lists' : null, parts.retouch ? 'Retouch' : null, parts.notes ? 'Notes' : null].filter((n): n is string => n !== null);
  if (names.length === 0) return null;
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} & ${names[1]!.toLowerCase()}`;
  return 'Details';
}

/** What the store offers for the photo panel, or null when it holds nothing (no toggle then). */
export function photoPanelOf(store: ProofingStore | null): string | null {
  return store ? photoPanelLabel({ lists: store.listsShown, retouch: store.retouchShown, notes: store.notesShown }) : null;
}

/**
 * The lightbox's photo panel (the ClientLightbox mockup): *Add to list* (T7.11), *Ask for a retouch*
 * (T7.10) and the notes thread (T7.9), each shown only when the gallery offers it.
 */
export function PhotoPanel({ photoId, studioName, notes }: { photoId: string; studioName: string; notes: boolean }) {
  return (
    <div className="flex flex-col gap-6">
      <ListPicker photoId={photoId} />
      <RetouchChips photoId={photoId} />
      {notes ? <NotesPanel photoId={photoId} studioName={studioName} /> : null}
    </div>
  );
}
