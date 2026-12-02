'use client';

import { useMemo, useRef, type ReactNode } from 'react';

import { galleryLayout, type GridKind } from '@/lib/gallery/layout';

import { useElementWidth } from './hooks';
import { thumbUrl, type PhotoRef, type MediaRoot } from './media';

/**
 * A set's photos in the gallery's grid (plan p06 D6.15): absolutely placed from the known sizes, so
 * nothing shifts while thumbnails load (`loading="lazy"`, the placeholder colour underneath). Each
 * photo is a button that opens it (the lightbox, T6.6); its name is "Photo N of M" (no filenames).
 * `protect` (selection galleries, D6.17): no context menu, no drag, no iOS callout on the images —
 * a deterrent only.
 */
export function PhotoGrid({
  photos,
  total,
  kind,
  media,
  galleryId,
  protect,
  onOpen,
  overlay,
}: {
  photos: readonly PhotoRef[];
  /** The set's photo count (M in "Photo N of M"). */
  total: number;
  kind: GridKind;
  media: MediaRoot;
  galleryId: string;
  protect: boolean;
  onOpen: (index: number) => void;
  /** Drawn over a tile's corner, beside its button (a button cannot hold another): the heart (p07 D7.20). */
  overlay?: (photo: PhotoRef, label: string) => ReactNode;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const width = useElementWidth(ref);
  const layout = useMemo(() => galleryLayout(kind, photos, width), [kind, photos, width]);
  const of = Math.max(total, photos.length);

  return (
    <ul ref={ref} className="relative w-full" style={{ height: layout.height }} data-grid={kind}>
      {width > 0
        ? photos.map((photo, index) => {
            const box = layout.boxes[index];
            if (!box) return null;
            const src = thumbUrl(media, galleryId, photo);
            return (
              <li key={photo.id} className="absolute" style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
                <button
                  type="button"
                  onClick={() => onOpen(index)}
                  className="block size-full overflow-hidden rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-ground"
                  style={{ backgroundColor: photo.color }}
                >
                  {src ? (
                    <img
                      src={src}
                      alt={`Photo ${index + 1} of ${of}`}
                      width={photo.w}
                      height={photo.h}
                      loading="lazy"
                      decoding="async"
                      draggable={protect ? false : undefined}
                      onContextMenu={protect ? (e) => e.preventDefault() : undefined}
                      className={`size-full object-cover ${protect ? 'select-none [-webkit-touch-callout:none]' : ''}`}
                    />
                  ) : (
                    <span className="sr-only">{`Photo ${index + 1} of ${of}`}</span>
                  )}
                </button>
                {photo.filename ? (
                  // The photographer's filename (p07 D7.8, D7.18: commercial clients sign off frames by name).
                  <span className="pointer-events-none absolute inset-x-2 bottom-2 flex">
                    <span className="truncate rounded-full bg-scrim/80 px-2 py-0.5 text-caption text-scrim-ink">{photo.filename}</span>
                  </span>
                ) : null}
                {overlay ? <div className="absolute right-2 top-2">{overlay(photo, `Photo ${index + 1} of ${of}`)}</div> : null}
              </li>
            );
          })
        : null}
    </ul>
  );
}
