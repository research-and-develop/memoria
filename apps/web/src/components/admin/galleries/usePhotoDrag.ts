'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { dropAt, type Placement } from './dropTarget';

/** A mouse drag starts after this many pixels; a touch drag after a still press this long. */
const MOUSE_SLOP = 6;
const TOUCH_SLOP = 10;
const LONG_PRESS_MS = 400;
/** Near the window's top or bottom edge the page scrolls while dragging. */
const EDGE = 64;
const EDGE_SPEED = 14;

export type DragState = { moving: ReadonlySet<string>; gap: number | null; x: number; y: number };

/**
 * Dragging photos in the grid (plan p05 T5.13, Open question 16c), with pointer events so mouse, pen
 * and touch all work: a press on a tile drags it, or the whole selection when the tile is selected.
 * Touch needs a still long press first, so a swipe still scrolls; once dragging, the page's touch
 * scrolling is held and the window scrolls near its edges instead. Escape cancels. The drop is a
 * `Placement` (`dropAt`) handed to `onDrop`; the click a drag ends with does not toggle a checkbox.
 * Tiles carry `data-photo-id`; the keyboard path is the bulk bar's.
 */
export function usePhotoDrag(input: {
  enabled: boolean;
  order: readonly string[];
  /** Which loaded photos can move (ready ones). */
  movable: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  more: boolean;
  onDrop: (placement: Placement) => void;
}) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const live = useRef(input);
  live.current = input;
  const dragRef = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const cleanup = useRef<(() => void) | null>(null);

  const update = (next: DragState | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  // Touch: once a drag is live, the page must not pan (a pan would cancel the pointer). Registered up
  // front and non-passive: a listener added mid-gesture comes too late on some browsers.
  useEffect(() => {
    const hold = (e: TouchEvent) => {
      if (dragRef.current) e.preventDefault();
    };
    document.addEventListener('touchmove', hold, { passive: false });
    return () => {
      document.removeEventListener('touchmove', hold);
      cleanup.current?.();
    };
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent, id: string) => {
    const { enabled, movable, selected, order } = live.current;
    if (!enabled || !movable.has(id) || e.button !== 0 || cleanup.current) return;
    if ((e.target as HTMLElement).closest('input')) return;
    const touch = e.pointerType === 'touch';
    // Only the pointer that pressed moves the drag: not a second finger, nor the synthetic mouse moves
    // Chrome sends at the cursor after a layout change.
    const pointerId = e.pointerId;
    const ours = (ev: PointerEvent) => ev.pointerId === pointerId && ev.pointerType === e.pointerType;
    const start = { x: e.clientX, y: e.clientY };
    const moving = new Set(selected.has(id) ? order.filter((p) => selected.has(p) && movable.has(p)) : [id]);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let frame = 0;
    let last = start;

    const gapAt = (x: number, y: number): number | null => {
      const tile = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-photo-id]');
      const index = tile ? live.current.order.indexOf(tile.dataset.photoId ?? '') : -1;
      if (!tile || index < 0) return dragRef.current?.gap ?? null;
      const box = tile.getBoundingClientRect();
      return x < box.left + box.width / 2 ? index : index + 1;
    };
    const begin = () => {
      update({ moving, gap: gapAt(last.x, last.y), x: last.x, y: last.y });
      const scroll = () => {
        const current = dragRef.current;
        if (!current) return;
        if (current.y < EDGE) window.scrollBy(0, -EDGE_SPEED);
        else if (current.y > window.innerHeight - EDGE) window.scrollBy(0, EDGE_SPEED);
        frame = requestAnimationFrame(scroll);
      };
      frame = requestAnimationFrame(scroll);
    };
    const move = (ev: PointerEvent) => {
      if (!ours(ev)) return;
      last = { x: ev.clientX, y: ev.clientY };
      const current = dragRef.current;
      if (current) {
        update({ ...current, gap: gapAt(ev.clientX, ev.clientY), x: ev.clientX, y: ev.clientY });
        return;
      }
      const distance = Math.hypot(ev.clientX - start.x, ev.clientY - start.y);
      if (touch && distance > TOUCH_SLOP) stop(); // a swipe: let the page scroll
      else if (!touch && distance > MOUSE_SLOP) begin();
    };
    const up = (ev: PointerEvent) => {
      if (!ours(ev)) return;
      const current = dragRef.current;
      if (current) {
        suppressClick.current = true;
        setTimeout(() => (suppressClick.current = false), 0);
        const placement = current.gap === null ? null : dropAt(live.current.order, current.moving, current.gap, live.current.more);
        if (placement) live.current.onDrop(placement);
      }
      stop();
    };
    const cancel = (ev: PointerEvent) => {
      if (ours(ev)) stop();
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') stop();
    };
    const menu = (ev: Event) => {
      if (touch) ev.preventDefault(); // the long press is ours, not the image's menu
    };
    function stop() {
      if (timer) clearTimeout(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('contextmenu', menu);
      cleanup.current = null;
      update(null);
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    window.addEventListener('contextmenu', menu);
    cleanup.current = stop;
    if (touch) timer = setTimeout(begin, LONG_PRESS_MS);
  }, []);

  /** On the tile, in the capture phase: the click that ends a drag is not a selection. */
  const onClickCapture = useCallback((e: React.MouseEvent) => {
    if (suppressClick.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  return { drag, onPointerDown, onClickCapture };
}
