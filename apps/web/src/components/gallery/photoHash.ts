'use client';

import { useSyncExternalStore } from 'react';

/**
 * The open photo lives in the URL hash (plan p06 D6.16): `#p=<id>`. A link with it opens the photo;
 * opening one from the grid PUSHES a history entry, so Back closes the lightbox; moving to the next or
 * previous photo REPLACES it, so Back does not step through every photo seen. `history.pushState` and
 * `replaceState` fire no event, so these helpers announce their change themselves.
 */
const CHANGED = 'gallery:photo';
/** Marks the history entry the lightbox pushed: closing it is then a Back. */
const PUSHED = 'galleryPhoto';

const PHOTO_HASH = /^#p=([A-Za-z0-9-]{1,64})$/;

/** The photo id in a hash, or null (anything else in the hash is not ours). */
export function parsePhotoHash(hash: string): string | null {
  return PHOTO_HASH.exec(hash)?.[1] ?? null;
}

export const photoHash = (id: string) => `#p=${id}`;

function announce() {
  window.dispatchEvent(new Event(CHANGED));
}

/** Opens a photo from the page: a new history entry. */
export function openPhoto(id: string) {
  window.history.pushState({ [PUSHED]: true }, '', photoHash(id));
  announce();
}

/** Shows another photo in the open lightbox: the same history entry. */
export function showPhoto(id: string) {
  window.history.replaceState(window.history.state, '', photoHash(id));
  announce();
}

/** Closes the lightbox: Back when we opened it, else (a link opened it) the hash is dropped in place. */
export function closePhoto() {
  const state: unknown = window.history.state;
  if (state && typeof state === 'object' && PUSHED in state) {
    window.history.back();
    return;
  }
  window.history.replaceState(state, '', `${window.location.pathname}${window.location.search}`);
  announce();
}

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  window.addEventListener('popstate', onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

/** The open photo's id (null on the server and when none is open). */
export function usePhotoHash(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => parsePhotoHash(window.location.hash),
    () => null,
  );
}
