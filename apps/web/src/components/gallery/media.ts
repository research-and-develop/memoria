import type { ViewPhoto } from '@/lib/edge/gallery/view';
import { displayKey, thumbKey } from '@/lib/galleries/keys';

/**
 * Photo URLs from the view (plan p06 D6.7): the public media base plus Phase 5's import-free keys, so
 * the browser builds them exactly as the server would. No base (development without a public media
 * domain) → no URL: the grid shows the placeholder colour.
 *
 * A **protected** gallery (D6.21–D6.23) never uses the media domain: its photos are same-origin URLs of
 * `worker.ts`'s image route, `/g/<slug>/i/<photoId>/<rev>/<thumb|display>.<ext>`, carrying the page's
 * `preview` token when there is one (a draft opened from a preview link).
 */
/** `filename`: only when the gallery shows filenames (the tuple's 7th element, p07 D7.8). */
export type PhotoRef = { id: string; w: number; h: number; color: string; rev: string; ext: ViewPhoto[5]; filename?: string };

export type MediaRoot = { kind: 'public'; base: string | null } | { kind: 'protected'; slug: string; preview: string | null };

export function mediaRoot(input: { media: string | null; slug: string; delivery: 'public' | 'protected' }, preview: string | null): MediaRoot {
  return input.delivery === 'protected' ? { kind: 'protected', slug: input.slug, preview } : { kind: 'public', base: input.media };
}

export function toPhotoRef([id, w, h, color, rev, ext, filename]: ViewPhoto): PhotoRef {
  return filename ? { id, w, h, color, rev, ext, filename } : { id, w, h, color, rev, ext };
}

type Variant = 'thumb' | 'display';

function photoUrl(root: MediaRoot, galleryId: string, p: Pick<PhotoRef, 'id' | 'rev' | 'ext'>, variant: Variant): string | null {
  if (root.kind === 'protected') {
    const query = root.preview ? `?${new URLSearchParams({ preview: root.preview })}` : '';
    return `/g/${root.slug}/i/${p.id}/${p.rev}/${variant}.${p.ext}${query}`;
  }
  if (!root.base) return null;
  return `${root.base}/${(variant === 'thumb' ? thumbKey : displayKey)(galleryId, p.id, p.rev, p.ext)}`;
}

export function thumbUrl(root: MediaRoot, galleryId: string, p: Pick<PhotoRef, 'id' | 'rev' | 'ext'>): string | null {
  return photoUrl(root, galleryId, p, 'thumb');
}

export function displayUrl(root: MediaRoot, galleryId: string, p: Pick<PhotoRef, 'id' | 'rev' | 'ext'>): string | null {
  return photoUrl(root, galleryId, p, 'display');
}
