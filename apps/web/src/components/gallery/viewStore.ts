'use client';

import { useSyncExternalStore } from 'react';

import type { GalleryView } from '@/lib/edge/gallery/view';

/**
 * The view JSON `worker.ts` injects as `<script id="__gallery" type="application/json">` (plan p06
 * D6.4, D6.7), read through `useSyncExternalStore`: the server snapshot (the build, and the hydration
 * render) is `null`, so the shell's markup and the first client render agree; the client snapshot is
 * parsed once and kept. `undefined` = no usable view (the shell opened directly, or a version this
 * build does not know).
 */
export const VIEW_SCRIPT_ID = '__gallery';
const VERSION = 1;

let cached: { el: Element | null; view: GalleryView | undefined } | null = null;

/** Parses and checks the script's JSON: the version and the two kinds. */
export function parseView(text: string | null | undefined): GalleryView | undefined {
  if (!text) return undefined;
  try {
    const value = JSON.parse(text) as Partial<GalleryView> | null;
    if (!value || value.v !== VERSION || (value.kind !== 'gallery' && value.kind !== 'gate')) return undefined;
    return value as GalleryView;
  } catch {
    return undefined;
  }
}

function readView(): GalleryView | undefined {
  const el = document.getElementById(VIEW_SCRIPT_ID);
  if (cached?.el !== el) cached = { el, view: parseView(el?.textContent) };
  return cached.view;
}

const subscribe = () => () => {};

/** `null` during the hydration render, then the view (or `undefined` when there is none). */
export function useGalleryView(): GalleryView | undefined | null {
  return useSyncExternalStore(subscribe, readView, () => null);
}
