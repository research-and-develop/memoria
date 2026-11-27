'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Button } from '@repo/ui/button';
import { twMerge } from '@repo/ui/cn';
import { Caption, Text } from '@repo/ui/typography';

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
};

/**
 * One set's photos (plan p05 → Screens, D5.14): pages of 200 from the API, thumbs at their aspect
 * ratio on the placeholder colour, lazily loaded; a checkbox per ready photo; *Cover* and *Hidden*
 * badges, and a heart badge with how many visitors chose it (p07 D7.19). T5.13: Shift-click selects a range, *Select all* / *Clear* the loaded photos; `hiddenOnly`
 * lists the hidden ones; with `onDrop` the ready photos can be dragged into place (`usePhotoDrag`), a
 * bar marking where they would land. `onLoaded` reports the loaded order (the bulk bar's moves).
 * `version` changes whenever the parent wants a reload (after a bulk action or an upload).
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
  onLoaded?: (order: string[], more: boolean) => void;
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
  useEffect(() => onLoaded?.(order, next !== null), [order, next, onLoaded]);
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
                {photo.hearts ? (
                  <span className="absolute right-2 top-2">
                    <Badge>
                      <span aria-hidden="true">♥ </span>
                      {photo.hearts}
                      <span className="sr-only">{photo.hearts === 1 ? ' visitor’s favourite' : ' visitors’ favourite'}</span>
                    </Badge>
                  </span>
                ) : null}
                <span className="absolute bottom-2 left-2 flex gap-1">
                  {photo.id === coverId ? <Badge>Cover</Badge> : null}
                  {photo.hidden ? <Badge>Hidden</Badge> : null}
                  {photo.status === 'uploading' ? <Badge>Unfinished</Badge> : null}
                </span>
              </label>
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

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full bg-scrim/80 px-2 py-0.5 font-sans text-micro font-semibold text-scrim-ink">{children}</span>;
}
