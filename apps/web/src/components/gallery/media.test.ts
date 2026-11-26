import { describe, expect, it } from 'vitest';

import { displayUrl, mediaRoot, thumbUrl } from './media';

const G = '9a11e700-0000-4000-8000-000000000001';
const P = { id: '0b5a29ce-2e47-4085-9e66-d2ec04debf13', rev: 'ab2cd3ef', ext: 'webp' as const };

describe('photo URLs (plan p06 D6.7, D6.23)', () => {
  it.each([
    ['public: the media domain and the stored key', { media: 'https://media.example.com', slug: 's-k2m4', delivery: 'public' as const }, null, {
      thumb: `https://media.example.com/galleries/${G}/${P.id}/ab2cd3ef/thumb.webp`,
      display: `https://media.example.com/galleries/${G}/${P.id}/ab2cd3ef/display.webp`,
    }],
    ['public without a media domain: none (the placeholder colour shows)', { media: null, slug: 's-k2m4', delivery: 'public' as const }, null, { thumb: null, display: null }],
    ['protected: same-origin image route, never the media domain', { media: 'https://media.example.com', slug: 's-k2m4', delivery: 'protected' as const }, null, {
      thumb: `/g/s-k2m4/i/${P.id}/ab2cd3ef/thumb.webp`,
      display: `/g/s-k2m4/i/${P.id}/ab2cd3ef/display.webp`,
    }],
    ['protected in a preview: the token rides along', { media: null, slug: 's-k2m4', delivery: 'protected' as const }, '1790000000.ab+c/d', {
      thumb: `/g/s-k2m4/i/${P.id}/ab2cd3ef/thumb.webp?preview=1790000000.ab%2Bc%2Fd`,
      display: `/g/s-k2m4/i/${P.id}/ab2cd3ef/display.webp?preview=1790000000.ab%2Bc%2Fd`,
    }],
  ])('%s', (_label, view, preview, expected) => {
    const root = mediaRoot(view, preview);
    expect({ thumb: thumbUrl(root, G, P), display: displayUrl(root, G, P) }).toEqual(expected);
  });
});
