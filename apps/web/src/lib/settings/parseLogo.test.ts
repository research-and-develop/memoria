import { describe, expect, it } from 'vitest';

import { logoFor, logoUrl, NO_LOGO, parseBrandingLogo, parseLogoRef } from './parseLogo';

const KEY = 'branding/logos/0b6f4a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.png';
const LOGO = { key: KEY, width: 600, height: 200, contentType: 'image/png' } as const;
const DARK = { ...LOGO, key: KEY.replace('.png', '.webp'), contentType: 'image/webp' } as const;

describe('parseLogoRef', () => {
  it.each([
    ['none', null, null],
    ['a logo', LOGO, LOGO],
    ['a WebP', DARK, DARK],
  ])('%s', (_label, value, expected) => {
    expect(parseLogoRef(value)).toEqual(expected);
  });

  it.each([
    ['another prefix', { ...LOGO, key: 'branding/watermarks/0b6f4a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.png' }],
    ['a path escape', { ...LOGO, key: 'branding/logos/../originals/x.png' }],
    ['a filename', { ...LOGO, key: 'branding/logos/my-logo.png' }],
    ['the extension disagrees with the type', { ...LOGO, contentType: 'image/webp' }],
    ['an SVG', { ...LOGO, key: KEY.replace('.png', '.svg'), contentType: 'image/svg+xml' }],
    ['too wide', { ...LOGO, width: 2001 }],
    ['no height', { ...LOGO, height: 0 }],
    ['a string', KEY],
  ])('%s → invalid', (_label, value) => {
    expect(parseLogoRef(value)).toBe('invalid');
  });
});

describe('parseBrandingLogo', () => {
  it('missing → no logo; both slots read', () => {
    expect(parseBrandingLogo(undefined)).toEqual({ ok: true, value: NO_LOGO });
    expect(parseBrandingLogo({ light: LOGO, dark: DARK })).toEqual({ ok: true, value: { light: LOGO, dark: DARK } });
  });

  it('typed input with a bad slot is refused; a stored one reads that slot as none, keeping the other', () => {
    const bad = { light: LOGO, dark: { ...DARK, key: 'x' } };
    expect(parseBrandingLogo(bad)).toMatchObject({ ok: false });
    expect(parseBrandingLogo(bad, { stored: true })).toEqual({ ok: true, value: { light: LOGO, dark: null } });
  });
});

describe('logoFor and logoUrl', () => {
  it.each([
    ['both: each its own', { light: LOGO, dark: DARK }, LOGO, DARK],
    ['light only: on both', { light: LOGO, dark: null }, LOGO, LOGO],
    ['dark only: on both', { light: null, dark: DARK }, DARK, DARK],
    ['none', NO_LOGO, null, null],
  ] as const)('%s', (_label, logo, onLight, onDark) => {
    expect(logoFor(logo, 'light')).toEqual(onLight);
    expect(logoFor(logo, 'dark')).toEqual(onDark);
  });

  it('a URL only with a media base and a checked key', () => {
    expect(logoUrl('https://media.example.com', LOGO)).toBe(`https://media.example.com/${KEY}`);
    expect(logoUrl(null, LOGO)).toBeNull();
    expect(logoUrl('', LOGO)).toBeNull();
    expect(logoUrl('https://media.example.com', null)).toBeNull();
    expect(logoUrl('https://media.example.com', { ...LOGO, key: '../x' })).toBeNull();
  });
});
