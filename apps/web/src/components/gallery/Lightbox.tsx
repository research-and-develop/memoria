'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { Button } from '@repo/ui/button';
import { Dialog } from '@repo/ui/dialog';
import { Text } from '@repo/ui/typography';

import { swipeStep } from '@/lib/gallery/swipe';

import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from './icons';
import { displayUrl, thumbUrl, type PhotoRef, type MediaRoot } from './media';

/** Photos left before the end of what is loaded when the next page is asked for. */
export const LOAD_AHEAD = 5;

export type LightboxProps = {
  photos: readonly PhotoRef[];
  index: number;
  /** The set's photo count (M in "N of M"). */
  total: number;
  /** More photos after the loaded ones (the set has a next page). */
  hasMore: boolean;
  media: MediaRoot;
  galleryId: string;
  protect: boolean;
  /** Move to another photo (by index in `photos`). */
  onShow: (index: number) => void;
  /** Load the set's next page (asked for a few photos before the end). */
  onLoadMore: () => void;
  /** Next past the last loaded photo: load the next page and move on to its first photo. */
  onNextPage: () => void;
  /** Close (Esc, the button, Back is handled by the hash). */
  onClose: () => void;
  /** The favourite control in the header's left slot (p07 D7.20), for the photo shown. */
  favourite?: (photo: PhotoRef, label: string) => ReactNode;
  /** `F` toggles the favourite (p07 D7.20). */
  onFavourite?: (photo: PhotoRef) => void;
  /** Approval mode (p07 D7.18): `A` approves, `X` rejects, `0` clears. */
  onVerdict?: (photo: PhotoRef, value: 'approve' | 'reject' | 'none') => void;
  /** *Download* for the photo shown (p09 T9.3), in the header before *Notes*. */
  download?: (photo: PhotoRef, label: string) => ReactNode;
  /** The photo's panel (p07 T7.9 notes, T7.10 retouch chips), behind a toggle in the header. */
  notes?: (photo: PhotoRef) => ReactNode;
  /** The toggle's and the panel's name: *Notes* by default (*Retouch*, *Retouch & notes*). */
  notesLabel?: string;
};

/**
 * The lightbox (plan p06 T6.6, D6.16): a full-screen native `<dialog>` in the lightbox palette (dark,
 * whatever the gallery's theme). The display copy at `object-contain` over its thumbnail (shown until
 * the display copy loads); the previous and next display copies preloaded; ←/→ and a swipe move, Esc
 * closes; the counter is announced; a filmstrip of thumbnails from `sm` up (a phone swipes). The
 * favourite (p07 D7.20) and the notes panel (p07 T7.9: beside the photo from `sm`, under it on a
 * phone; it stays open from photo to photo); downloads arrive with Phase 9. Keys typed into a field
 * stay the field's.
 */
const VERDICT_KEYS: Record<string, 'approve' | 'reject' | 'none'> = { a: 'approve', A: 'approve', x: 'reject', X: 'reject', '0': 'none' };

export function Lightbox({
  photos,
  index,
  total,
  hasMore,
  media,
  galleryId,
  protect,
  onShow,
  onLoadMore,
  onNextPage,
  onClose,
  favourite,
  onFavourite,
  onVerdict,
  notes,
  notesLabel = 'Notes',
  download,
}: LightboxProps) {
  const photo = photos[index];
  const of = Math.max(total, photos.length);
  const hasPrev = index > 0;
  const hasNext = index < photos.length - 1 || hasMore;
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const notesId = useId();

  const step = (by: -1 | 1) => {
    const to = index + by;
    if (to < 0) return;
    if (to < photos.length) onShow(to);
    else if (hasMore) onNextPage();
  };

  // The neighbours' display copies, so ←/→ shows them at once.
  useEffect(() => {
    for (const i of [index + 1, index - 1]) {
      const p = photos[i];
      const src = p ? displayUrl(media, galleryId, p) : null;
      if (src) new Image().src = src;
    }
  }, [index, photos, media, galleryId]);

  // Near the end of what is loaded: the next page, before the visitor reaches it.
  useEffect(() => {
    if (hasMore && index >= photos.length - LOAD_AHEAD) onLoadMore();
  }, [hasMore, index, photos.length, onLoadMore]);

  const start = useRef<{ id: number; x: number; y: number } | null>(null);

  if (!photo) return null;
  const label = `Photo ${index + 1} of ${of}`;
  const thumb = thumbUrl(media, galleryId, photo);
  const display = displayUrl(media, galleryId, photo);
  const deterrent = protect ? { draggable: false, onContextMenu: (e: React.MouseEvent) => e.preventDefault() } : {};

  return (
    <Dialog
      open
      onClose={onClose}
      variant="fullscreen"
      aria-label="Photo viewer"
      data-gallery-theme="lightbox"
      className="bg-ground"
      onKeyDown={(e) => {
        if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
        if (e.key === 'ArrowLeft') step(-1);
        else if (e.key === 'ArrowRight') step(1);
        else if ((e.key === 'f' || e.key === 'F') && onFavourite && !e.metaKey && !e.ctrlKey && !e.altKey) onFavourite(photo);
        else if (onVerdict && !e.metaKey && !e.ctrlKey && !e.altKey && VERDICT_KEYS[e.key]) onVerdict(photo, VERDICT_KEYS[e.key]!);
        else return;
        e.preventDefault();
      }}
    >
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-3 px-3 py-2 sm:px-6">
          {favourite ? <div className="flex min-h-11 min-w-11 items-center justify-center">{favourite(photo, label)}</div> : <span className="size-10" aria-hidden />}
          <Text as="p" size="body-sm" tone="muted" aria-live="polite" aria-atomic="true" className="flex-1 text-center tabular-nums">
            {photo.filename ? `${index + 1} of ${of} · ${photo.filename}` : `${index + 1} of ${of}`}
          </Text>
          {download ? download(photo, label) : null}
          {notes ? (
            <Button variant="scrim" size="sm" pill aria-expanded={notesOpen} aria-controls={notesId} onClick={() => setNotesOpen((open) => !open)}>
              {notesLabel}
            </Button>
          ) : null}
          <Button variant="scrim" size="icon" pill aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <div
            className={`relative min-h-0 flex-1 touch-pan-y touch-pinch-zoom ${protect ? 'select-none [-webkit-touch-callout:none]' : ''}`}
            data-testid="lightbox-stage"
            onContextMenu={deterrent.onContextMenu}
            onPointerDown={(e) => {
              start.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
            }}
            onPointerCancel={() => {
              start.current = null;
            }}
            onPointerUp={(e) => {
              const s = start.current;
              start.current = null;
              if (!s || s.id !== e.pointerId) return;
              const by = swipeStep(e.clientX - s.x, e.clientY - s.y);
              if (by !== 0) step(by);
            }}
          >
            {thumb ? <img src={thumb} alt="" aria-hidden className="absolute inset-0 size-full object-contain" {...deterrent} /> : null}
            {display ? (
              <img
                key={photo.id}
                src={display}
                alt={label}
                decoding="async"
                onLoad={() => setLoadedId(photo.id)}
                className={`absolute inset-0 size-full object-contain transition-opacity motion-reduce:transition-none ${loadedId === photo.id ? 'opacity-100' : 'opacity-0'}`}
                {...deterrent}
              />
            ) : (
              <span className="sr-only">{label}</span>
            )}
            {hasPrev ? (
              <Button variant="scrim" size="icon" pill aria-label="Previous photo" onClick={() => step(-1)} className="absolute left-2 top-1/2 -translate-y-1/2 sm:left-4">
                <ChevronLeftIcon />
              </Button>
            ) : null}
            {hasNext ? (
              <Button variant="scrim" size="icon" pill aria-label="Next photo" onClick={() => step(1)} className="absolute right-2 top-1/2 -translate-y-1/2 sm:right-4">
                <ChevronRightIcon />
              </Button>
            ) : null}
          </div>
          {notes && notesOpen ? (
            <aside id={notesId} aria-label={notesLabel} className="max-h-[45%] flex-none overflow-y-auto border-t border-line bg-surface px-4 py-4 sm:max-h-none sm:w-80 sm:border-l sm:border-t-0">
              {notes(photo)}
            </aside>
          ) : null}
        </div>
        <Filmstrip photos={photos} index={index} of={of} media={media} galleryId={galleryId} onShow={onShow} />
      </div>
    </Dialog>
  );
}

function Filmstrip({
  photos,
  index,
  of,
  media,
  galleryId,
  onShow,
}: Pick<LightboxProps, 'photos' | 'index' | 'media' | 'galleryId' | 'onShow'> & { of: number }) {
  const current = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    current.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [index]);

  return (
    <ul aria-label="Filmstrip" className="flex gap-1.5 overflow-x-auto px-3 pb-3 pt-2 max-sm:hidden sm:px-6">
      {photos.map((p, i) => {
        const src = thumbUrl(media, galleryId, p);
        const here = i === index;
        return (
          <li key={p.id} className="flex-none">
            <button
              ref={here ? current : undefined}
              type="button"
              aria-label={`Photo ${i + 1} of ${of}`}
              aria-current={here ? 'true' : undefined}
              onClick={() => onShow(i)}
              className={`block size-16 overflow-hidden rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${here ? 'ring-2 ring-ink' : 'opacity-60 hover:opacity-100'}`}
              style={{ backgroundColor: p.color }}
            >
              {src ? <img src={src} alt="" loading="lazy" decoding="async" draggable={false} className="size-full object-cover" /> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
