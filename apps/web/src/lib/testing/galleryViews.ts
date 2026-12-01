import { tokenHex } from '@repo/ui/theme/tokens';

import { VIEW_SCRIPT_ID } from '@/components/gallery/viewStore';
import type { GalleryGateView, GalleryPageView, ViewPhoto } from '@/lib/edge/gallery/view';

/** Test views for the client gallery's components (plan p06 T6.5); only tests import this file. */
export const GALLERY_ID = '9a11e700-0000-4000-8000-000000000001';
export const SET_A = '5e7a0000-0000-4000-8000-00000000000a';
export const SET_B = '5e7a0000-0000-4000-8000-00000000000b';
export const MEDIA = 'https://media.example.com';
/** A placeholder colour (any #RRGGBB: one of the theme's, so no literal). */
const GREY = tokenHex('ink-muted');

export const photo = (n: number, w = 300, h = 200): ViewPhoto => [`0000000${n}-0000-4000-8000-000000000000`, w, h, GREY, 'abcdefgh', 'webp'];

export function pageView(overrides: Partial<GalleryPageView['gallery']> = {}, rest: Partial<Omit<GalleryPageView, 'gallery'>> = {}): GalleryPageView {
  return {
    v: 1,
    kind: 'gallery',
    gallery: {
      id: GALLERY_ID,
      slug: 'maria-jonas-k2m4',
      title: 'Maria & Jonas',
      date: '2026-09-14',
      purpose: 'sharing',
      welcome: 'Thank you for a lovely day.\nEnjoy!',
      cover: { id: '0000000c-0000-4000-8000-000000000000', w: 1600, h: 1067, color: GREY, rev: 'cdefgh23', ext: 'webp' },
      theme: 'light',
      accent: 'pine',
      font: 'classic',
      grid: 'justified',
      sort: 'filename',
      protect: false,
      delivery: 'public',
      ...overrides,
    },
    studio: { name: 'Lumen Studio', website: 'https://lumen.example', locale: 'en-GB', timeZone: 'UTC', logo: { light: null, dark: null } },
    media: MEDIA,
    sets: [
      { id: SET_A, name: 'Ceremony', count: 5 },
      { id: SET_B, name: 'Party', count: 2 },
    ],
    page: { setId: SET_A, photos: [photo(1), photo(2), photo(3)], next: 'c1' },
    proofing: null,
    downloads: null,
    me: null,
    ...rest,
  };
}

export function gateView(): GalleryGateView {
  return {
    v: 1,
    kind: 'gate',
    gallery: { slug: 'maria-jonas-k2m4', title: 'Maria & Jonas', theme: 'dark', accent: 'pine', font: 'classic' },
    studio: { name: 'Lumen Studio', website: null, locale: 'en-GB', timeZone: 'UTC', logo: { light: null, dark: null } },
    turnstileSiteKey: '1x00000000000000000000AA',
  };
}

/** Puts the view where `worker.ts` would: `<script id="__gallery" type="application/json">`. */
export function injectView(view: unknown): () => void {
  const script = document.createElement('script');
  script.id = VIEW_SCRIPT_ID;
  script.type = 'application/json';
  script.textContent = typeof view === 'string' ? view : JSON.stringify(view);
  document.body.appendChild(script);
  return () => script.remove();
}
