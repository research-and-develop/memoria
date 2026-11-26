import type { ViewPhoto } from '@/lib/edge/gallery/view';
import { displayKey, thumbKey } from '@/lib/galleries/keys';

/**
 * Photo URLs from the view (plan p06 D6.7): the public media base plus Phase 5's import-free keys, so
 * the browser builds them exactly as the server would. No base (development without a public media
 * domain) → no URL: the grid shows the placeholder colour.
 */
export type PhotoRef = { id: string; w: number; h: number; color: string; rev: string; ext: ViewPhoto[5] };

export function toPhotoRef([id, w, h, color, rev, ext]: ViewPhoto): PhotoRef {
  return { id, w, h, color, rev, ext };
}

export function thumbUrl(media: string | null, galleryId: string, p: Pick<PhotoRef, 'id' | 'rev' | 'ext'>): string | null {
  return media ? `${media}/${thumbKey(galleryId, p.id, p.rev, p.ext)}` : null;
}

export function displayUrl(media: string | null, galleryId: string, p: Pick<PhotoRef, 'id' | 'rev' | 'ext'>): string | null {
  return media ? `${media}/${displayKey(galleryId, p.id, p.rev, p.ext)}` : null;
}
