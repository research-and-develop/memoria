import type { VisitorState } from '@/lib/proofing/state';

/**
 * The named lists' pure parts (plan p07 D7.17, T7.11, T7.12b), for the proofing store: the snapshot's
 * shape and the membership helpers. Kept apart from `store.ts` (the 700-line guard).
 */

/** A named list in the snapshot. `shared`: a link to it is live (*Share list*), revocable (*Stop sharing*). */
export type ListState = { id: string; name: string; shared: boolean; photos: readonly string[] };

export type ListResult = { ok: true; id: string } | { ok: false; field: string | null; message: string };

/** *Share list* / *Stop sharing*: the link when shared (null when it was stopped). */
export type ShareResult = { ok: true; url: string | null } | { ok: false; message: string };

export const memberKey = (listId: string, photoId: string) => `${listId}|${photoId}`;

/** The photos with `photoId` in (appended) or out. */
export const withMember = (photos: readonly string[], photoId: string, on: boolean): string[] =>
  on ? (photos.includes(photoId) ? [...photos] : [...photos, photoId]) : photos.filter((p) => p !== photoId);

export function listStates(me: VisitorState | null): ListState[] {
  return (me?.lists ?? []).map((l) => ({ id: l.id, name: l.name, shared: l.shared, photos: [...l.photos] }));
}

export function memberKeys(me: VisitorState | null): Set<string> {
  const keys = new Set<string>();
  for (const l of me?.lists ?? []) for (const photo of l.photos) keys.add(memberKey(l.id, photo));
  return keys;
}
