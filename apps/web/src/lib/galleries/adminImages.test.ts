import { afterEach, describe, expect, it } from 'vitest';

import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { deriveGalleryKeys, verifyPreviewToken } from '@/lib/edge/gallery/access';

import { adminThumbs } from './adminImages';

const SECRET = new Uint8Array(32).fill(3);
const DEV = { NEXTJS_ENV: 'development', MEDIA_DEV_SIGNING_SECRET: 'test-media-dev-signing-secret-0123456789' };
const G = { id: '9a11e700-0000-4000-8000-000000000001', slug: 'maria-jonas-k7x2qpm4rt' };
const P = { id: '0b5a29ce-2e47-4085-9e66-d2ec04debf13', rev: 'ab2cd3ef', ext: 'webp' as const };

afterEach(() => resetTestPlatform());

describe('adminThumbs (plan p06 D6.23)', () => {
  it('a protected gallery: the image route with a preview token valid for that gallery, one token per gallery', async () => {
    useTestPlatform({ env: { ...DEV, SETTINGS_ENCRYPTION_KEY: btoa(String.fromCharCode(...SECRET)) } });
    const thumbs = adminThumbs();
    const url = (await thumbs({ ...G, delivery: 'protected' }, P))!;
    const parsed = new URL(url, 'https://studio.example.test');
    expect(parsed.pathname).toBe(`/g/${G.slug}/i/${P.id}/${P.rev}/thumb.webp`);
    const token = parsed.searchParams.get('preview');
    expect(await verifyPreviewToken((await deriveGalleryKeys(SECRET)).preview, token, { galleryId: G.id, now: new Date() })).toBe(true);
    const again = new URL((await thumbs({ ...G, delivery: 'protected' }, { ...P, id: '1b5a29ce-2e47-4085-9e66-d2ec04debf13' }))!, 'https://x').searchParams.get('preview');
    expect(again).toBe(token);
  });

  it('a public gallery keeps the media URL (here the development read route)', async () => {
    useTestPlatform({ env: DEV });
    expect(await adminThumbs()({ ...G, delivery: 'public' }, P)).toMatch(/^\/api\/blobs\/read\?t=/);
  });

  it('a protected gallery without SETTINGS_ENCRYPTION_KEY: no URL (the placeholder colour shows)', async () => {
    useTestPlatform({ env: DEV });
    expect(await adminThumbs()({ ...G, delivery: 'protected' }, P)).toBeNull();
  });
});
