'use client';

import { useEffect, useState, type RefObject } from 'react';

/** The element's content width, kept current by a `ResizeObserver` (0 before the first measure). */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w !== undefined) setWidth(Math.round(w));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** Whether a media query matches; `false` until mounted (the layout is mobile-first). */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    setMatches(list.matches);
    const onChange = () => setMatches(list.matches);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

let preview: { token: string | null } | null = null;

/**
 * A `?preview=` token (plan p06 D6.11), taken from the address bar ONCE per page load and removed
 * from it with `history.replaceState` (the hash kept), so a copied or shared link never carries it.
 * Module state, not an effect's: StrictMode's second mount would otherwise find it already gone.
 */
export function takePreviewToken(): string | null {
  if (preview) return preview.token;
  const url = new URL(window.location.href);
  const token = url.searchParams.get('preview');
  preview = { token: token || null };
  if (token !== null) {
    url.searchParams.delete('preview');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }
  return preview.token;
}

/**
 * A *Continue on another device* link's `?continue=` (plan p07 D7.16): `worker.ts` has already set the
 * cookie from it, so the gallery page removes it from the address bar at once (the hash kept): a copied
 * link never carries it. The gate leaves it, so the page after the password still sees it.
 */
export function stripContinueParam(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('continue')) return;
  url.searchParams.delete('continue');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

/** Tests only: forget the token taken from a previous page. */
export function resetPreviewToken(): void {
  preview = null;
}

export function usePreviewToken(): string | null {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => setToken(takePreviewToken()), []);
  return token;
}
