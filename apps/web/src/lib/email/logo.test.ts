import { describe, expect, it } from 'vitest';

import { parseConfig } from '@repo/platform/config';

import { emailContext } from './context';
import { renderLayout } from './layout';
import { emailLogo } from './logo';

const KEY = 'branding/logos/0b6f4a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.png';
const ref = (width: number, height: number) => ({ key: KEY, width, height, contentType: 'image/png' as const });
// The relay's config: the public media base and nothing else of media (no S3 settings).
const RELAY = parseConfig({ MEDIA_PUBLIC_BASE_URL: 'https://media.example.com' });

describe('emailLogo', () => {
  it('the relay parses a config with only the media base: no S3 settings needed', () => {
    expect(RELAY.media).toMatchObject({ publicBaseUrl: 'https://media.example.com', s3: null });
  });

  it.each([
    ['wide: limited by the width', ref(800, 200), 160, 40],
    ['tall: limited by the height', ref(300, 300), 48, 48],
    ['small: never enlarged', ref(120, 30), 120, 30],
  ])('%s', (_label, light, width, height) => {
    expect(emailLogo({ light, dark: null }, RELAY)).toEqual({ src: `https://media.example.com/${KEY}`, width, height });
  });

  it('the light logo, else the dark one', () => {
    const dark = { ...ref(400, 100), key: KEY.replace('.png', '.webp'), contentType: 'image/webp' as const };
    expect(emailLogo({ light: null, dark }, RELAY)?.src).toBe(`https://media.example.com/${dark.key}`);
  });

  it.each([
    ['no logo', { light: null, dark: null }, RELAY],
    ['no public media domain (not deployed yet, or development)', { light: ref(400, 100), dark: null }, parseConfig({})],
    ['a key outside the blob prefixes', { light: { ...ref(400, 100), key: 'elsewhere/x.png' }, dark: null }, RELAY],
  ])('%s → none (the studio name, never a broken image)', (_label, logo, config) => {
    expect(emailLogo(logo, config)).toBeNull();
  });
});

describe('the layout header', () => {
  it('a logo: the image with its size and the studio name as alt, escaped', () => {
    const ctx = emailContext({ name: 'A & "B"', siteUrl: null }, { logo: { src: 'https://media.example.com/x.png?a=1&b=2', width: 160, height: 40 } });
    const { html, text } = renderLayout(ctx, { heading: 'h', paragraphs: [] });
    expect(html).toContain('<img src="https://media.example.com/x.png?a=1&amp;b=2" width="160" height="40" alt="A &amp; &quot;B&quot;"');
    expect(text.startsWith('A & "B"')).toBe(true);
  });

  it('no logo: the studio name in text', () => {
    const { html } = renderLayout(emailContext({ name: 'Lumen', siteUrl: null }), { heading: 'h', paragraphs: [] });
    expect(html).not.toContain('<img');
    expect(html).toContain('>Lumen</td>');
  });
});
