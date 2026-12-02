'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Button } from '@repo/ui/button';
import { twMerge } from '@repo/ui/cn';
import { Caption, Text } from '@repo/ui/typography';

import { Icon } from '@/components/admin/icons';

import { adminFetch } from './adminFetch';
import type { Placement } from './dropTarget';
import { clickSelection } from './selection';
import { usePhotoDrag } from './usePhotoDrag';

export type ManagerPhoto = {
  id: string;
  filename: string;
  width: number;
  height: number;
  color: string;
  hidden: boolean;
  status: 'uploading' | 'ready' | 'deleted';
  thumbUrl: string | null;
  /** Visitors with it in their favourites (plan p07 D7.19); absent before Phase 7. */
  hearts?: number;
  /** Visitor notes on it (p07 D7.14): one still unread, all read, or none. */
  notes?: 'unread' | 'read' | 'none';
  /** Single downloads of it (plan p09 D9.11); ZIPs are counted per action, not per photo. */
  downloads?: number;
  /** How many retouch kinds visitors asked for (p07 D7.19). */
  retouch?: number;
  /** The current rev (plan p05 M5): what a replace is matched against. */
  rev?: string;
  /** Replaced with an edited version (plan p05 T5.12). */
  edited?: boolean;
};

/**
 * One set's photos (plan p05 → Screens, D5.14): pages of 200 from the API, thumbs at their aspect
 * ratio on the placeholder colour, lazily loaded; a checkbox per ready photo; *Cover* and *Hidden*
 * badges, and a heart badge with how many visitors chose it (p07 D7.19). T5.13: Shift-click selects a range, *Select all* / *Clear* the loaded photos; `hiddenOnly`
 * lists the hidden ones; with `onDrop` the ready photos can be dragged into place (`usePhotoDrag`), a
 * bar marking where they would land. `onLoaded` reports the loaded order (the bulk bar's moves).
 * `version` changes whenever the parent wants a reload (after a bulk action or an upload).
 * With `onOpenProofing`, the hearts and notes badge is a button that opens the photo's drawer.
 */
export function PhotoGrid({
  galleryId,
  setId,
  coverId,
  version,
  selected,
  onSelectedChange,
  hiddenOnly = false,
  onDrop,
  onLoaded,
  onOpenProofing,
}: {
  galleryId: string;
  setId: string;
  coverId: string | null;
  version: number;
  selected: ReadonlySet<string>;
  onSelectedChange: (next: Set<string>) => void;
  hiddenOnly?: boolean;
  /** Present when the photos can be reordered (not under a filter). */
  onDrop?: (placement: Placement) => void;
  /** The loaded order, whether more pages exist, and the loaded photos (the bulk bar's *Replace…*). */
  onLoaded?: (order: string[], more: boolean, photos: readonly ManagerPhoto[]) => void;
  onOpenProofing?: (photo: ManagerPhoto) => void;
}) {
  const [photos, setPhotos] = useState<ManagerPhoto[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The last plainly clicked photo: where a Shift-click range starts. */
  const anchor = useRef<string | null>(null);

  const page = useCallback(
    (cursor: string | null, signal?: AbortSignal) =>
      adminFetch<ManagerPhoto[]>(
        `/api/admin/galleries/${galleryId}/photos?${new URLSearchParams({ set_id: setId, ...(hiddenOnly ? { hidden: '1' } : {}), ...(cursor ? { cursor } : {}) })}`,
        { signal },
      ),
    [galleryId, setId, hiddenOnly],
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoaded(false);
    void page(null, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) {
        anchor.current = null;
        setPhotos(result.data);
        setNext((result.body.next as string | null) ?? null);
        setError(null);
      } else {
        setError(result.error);
      }
      setLoaded(true);
    });
    return () => controller.abort();
  }, [page, version]);

  async function more() {
    if (!next) return;
    const result = await page(next);
    if (result.ok) {
      setPhotos((previous) => [...previous, ...result.data]);
      setNext((result.body.next as string | null) ?? null);
    } else setError(result.error);
  }

  const toggle = (id: string, shift: boolean) => {
    const order = photos.map((p) => ({ id: p.id, selectable: p.status === 'ready' }));
    onSelectedChange(clickSelection({ order, selected, anchor: anchor.current, id, shift }));
    anchor.current = id;
  };
  const ready = photos.filter((p) => p.status === 'ready');
  const order = useMemo(() => photos.map((p) => p.id), [photos]);
  const movable = useMemo(() => new Set(ready.map((p) => p.id)), [ready]);
  useEffect(() => onLoaded?.(order, next !== null, photos), [order, next, onLoaded, photos]);
  const { drag, onPointerDown, onClickCapture } = usePhotoDrag({ enabled: onDrop !== undefined, order, movable, selected, more: next !== null, onDrop: (p) => onDrop?.(p) });

  if (error) return <Text tone="danger">{error}</Text>;
  if (loaded && photos.length === 0) return <Caption>{hiddenOnly ? 'No hidden photos in this set.' : 'No photos in this set yet.'}</Caption>;

  return (
    <div className="flex flex-col gap-4">
      {ready.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" disabled={ready.every((p) => selected.has(p.id))} onClick={() => onSelectedChange(new Set([...selected, ...ready.map((p) => p.id)]))}>
            Select all
          </Button>
          <Button variant="ghost" size="sm" disabled={selected.size === 0} onClick={() => onSelectedChange(new Set())}>
            Clear
          </Button>
          <Caption>Shift-click selects a range.{onDrop ? ' Drag photos to reorder them (on touch, press and hold first).' : ''}</Caption>
        </div>
      ) : null}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {photos.map((photo, index) => {
          const isSelected = selected.has(photo.id);
          const isReady = photo.status === 'ready';
          return (
            <li
              key={photo.id}
              data-photo-id={photo.id}
              className="relative"
              onPointerDown={(e) => onPointerDown(e, photo.id)}
              onClickCapture={onClickCapture}
            >
              {drag?.gap === index ? <DropMark side="left" /> : null}
              {drag?.gap === photos.length && index === photos.length - 1 ? <DropMark side="right" /> : null}
              <label
                className={twMerge(
                  'relative block select-none overflow-hidden rounded-control ring-offset-2 ring-offset-ground [-webkit-touch-callout:none]',
                  isReady && 'cursor-pointer',
                  isSelected && 'ring-2 ring-focus',
                  drag?.moving.has(photo.id) && 'opacity-40',
                )}
                style={{ aspectRatio: `${photo.width} / ${photo.height}`, backgroundColor: photo.color }}
              >
                {photo.thumbUrl ? <img src={photo.thumbUrl} alt={photo.filename} loading="lazy" draggable={false} className={twMerge('size-full object-cover', photo.hidden && 'opacity-50')} /> : null}
                {isReady ? (
                  <input
                    type="checkbox"
                    checked={isSelected}
                    // A checkbox's change comes from a click (mouse, or Space): its Shift key is the range's.
                    onChange={(e) => toggle(photo.id, (e.nativeEvent as MouseEvent).shiftKey === true)}
                    aria-label={`Select ${photo.filename}`}
                    className="absolute left-2 top-2 size-5 accent-accent"
                  />
                ) : null}
                {!onOpenProofing && proofed(photo) ? (
                  <span className="absolute right-2 top-2">
                    <Badge>
                      <ProofingMarks photo={photo} />
                    </Badge>
                  </span>
                ) : null}
                {photo.downloads ? (
                  <span className="absolute bottom-2 right-2">
                    <Badge>
                      <Icon name="download" size={12} strokeWidth={2.25} />
                      {photo.downloads}
                      <span className="sr-only">{photo.downloads === 1 ? ' download' : ' downloads'}</span>
                    </Badge>
                  </span>
                ) : null}
                <span className="absolute bottom-2 left-2 flex gap-1">
                  {photo.id === coverId ? <Badge>Cover</Badge> : null}
                  {photo.hidden ? <Badge>Hidden</Badge> : null}
                  {photo.edited ? <Badge>Edited</Badge> : null}
                  {photo.status === 'uploading' ? <Badge>Unfinished</Badge> : null}
                </span>
              </label>
              {onOpenProofing && proofed(photo) ? (
                // Outside the label: a button inside it would be a second control of the checkbox.
                <button
                  type="button"
                  onClick={() => onOpenProofing(photo)}
                  className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-scrim/80 px-2 py-0.5 font-sans text-micro font-semibold text-scrim-ink hover:bg-scrim focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus coarse:before:absolute coarse:before:-inset-3 coarse:before:content-['']"
                >
                  <ProofingMarks photo={photo} then={`, open the client proofing of ${photo.filename}`} />
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {drag
        ? createPortal(
        <span
          aria-hidden="true"
          className="pointer-events-none fixed z-20 rounded-full bg-scrim/80 px-2 py-0.5 font-sans text-micro font-semibold text-scrim-ink"
          style={{ left: drag.x + 14, top: drag.y + 14 }}
        >
          {drag.moving.size === 1 ? '1 photo' : `${drag.moving.size} photos`}
        </span>,
            // On the body: an ancestor that makes a containing block would carry a `fixed` badge away from the pointer.
            document.body,
          )
        : null}
      {next ? (
        <Button variant="secondary" className="self-center" onClick={() => void more()}>
          Load more
        </Button>
      ) : null}
    </div>
  );
}

/** Where a drag would put the photos: a bar in the gap before (or after) this tile. */
function DropMark({ side }: { side: 'left' | 'right' }) {
  return <span aria-hidden="true" className={twMerge('absolute inset-y-0 z-10 w-1 rounded-full bg-accent', side === 'left' ? '-left-1.5' : '-right-1.5')} />;
}

/** A photo with something to show in its drawer: a heart, a retouch request or a note. */
const proofed = (photo: ManagerPhoto) => (photo.hearts ?? 0) > 0 || (photo.retouch ?? 0) > 0 || (photo.notes !== undefined && photo.notes !== 'none');

/** What the badge says to a screen reader: its parts joined by commas (the visible marks are hidden from it). Pure. */
export function proofingWords(photo: Pick<ManagerPhoto, 'hearts' | 'retouch' | 'notes'>): string {
  const parts: string[] = [];
  if (photo.hearts) parts.push(`${photo.hearts} ${photo.hearts === 1 ? 'visitor’s favourite' : 'visitors’ favourite'}`);
  if (photo.retouch) parts.push(`${photo.retouch} ${photo.retouch === 1 ? 'retouch asked for' : 'retouches asked for'}`);
  if (photo.notes === 'unread') parts.push('unread notes');
  if (photo.notes === 'read') parts.push('notes, all read');
  return parts.join(', ');
}

/** "♥ 2", a retouch mark with its count and a note mark (a dot while one is unread); one phrase for a screen reader. */
function ProofingMarks({ photo, then = '' }: { photo: ManagerPhoto; then?: string }) {
  return (
    <>
      {photo.hearts ? <span aria-hidden="true">{`♥ ${photo.hearts}`}</span> : null}
      {photo.retouch ? (
        <span aria-hidden="true" className="inline-flex items-center gap-0.5">
          <Icon name="retouch" size={12} strokeWidth={2.25} />
          {photo.retouch}
        </span>
      ) : null}
      {photo.notes === 'unread' || photo.notes === 'read' ? (
        <span aria-hidden="true" className="relative inline-flex">
          <Icon name="note" size={12} strokeWidth={2.25} />
          {photo.notes === 'unread' ? <span className="absolute -right-1 -top-1 size-1.5 rounded-full bg-accent ring-1 ring-scrim" /> : null}
        </span>
      ) : null}
      {/* One span: separate ones are read with a gap ("unread notes , open …"). */}
      <span className="sr-only">{`${proofingWords(photo)}${then}`}</span>
    </>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center gap-1 rounded-full bg-scrim/80 px-2 py-0.5 font-sans text-micro font-semibold text-scrim-ink">{children}</span>;
}
