import { describe, expect, it } from 'vitest';

import { BRANDING_DEFAULTS } from '@/lib/settings/parseBrandingInput';
import { GALLERY_DEFAULTS } from '@/lib/settings/parseGalleryDefaultsInput';

import type { DownloadMode } from './gallerySettings';
import { parseGalleryInput, parseGalleryPatch } from './parseGalleryInput';

const ctx = { defaults: GALLERY_DEFAULTS, branding: BRANDING_DEFAULTS };
const parse = (body: Record<string, unknown>) => parseGalleryInput({ title: 'Maria & Jonas', ...body }, ctx);

describe('parseGalleryInput', () => {
  it('fills the defaults: purpose sizes, the watermark for selection galleries, the branding look', () => {
    const result = parse({});
    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({
        purpose: 'selection',
        access: 'link',
        password: null,
        display: GALLERY_DEFAULTS.display.selection,
        thumb: GALLERY_DEFAULTS.thumb,
        watermark: true,
        theme: 'auto',
        accent: 'pine',
        font: 'classic',
        sort: 'filename',
      }),
    });
    expect(parse({ purpose: 'sharing' })).toMatchObject({ ok: true, value: { display: GALLERY_DEFAULTS.display.sharing, watermark: false } });
  });

  it('cleans the text fields: trimmed, invisible characters removed, empty → null', () => {
    const result = parse({ title: '  Maria​ & Jonas‮ ', clientName: '  ', clientEmail: ' maria@EXAMPLE.com ', shootDate: '' });
    expect(result).toMatchObject({ ok: true, value: { title: 'Maria & Jonas', clientName: null, clientEmail: 'maria@example.com', shootDate: null } });
  });

  it.each([
    ['title', { title: '   ' }],
    ['title', { title: 'x'.repeat(121) }],
    ['shootDate', { shootDate: '2026-02-30' }],
    ['clientName', { clientName: 'x'.repeat(81) }],
    ['clientEmail', { clientEmail: 'nope' }],
    ['slugBase', { slugBase: 'Upper' }],
    ['slugBase', { slugBase: 'x'.repeat(41) }],
    ['purpose', { purpose: 'other' }],
    ['access', { access: 'open' }],
    ['password', { access: 'password' }],
    ['password', { access: 'password', password: 'short' }],
    ['password', { access: 'password', password: ' spaced-out ' }],
    ['password', { access: 'password', password: 'x'.repeat(65) }],
    ['display', { display: { longEdge: 300, quality: 75 } }],
    ['display', { display: { longEdge: 1600, quality: 99 } }],
    ['display', { display: { longEdge: 800, quality: 75 } }],
    ['watermark', { watermark: 'yes' }],
    ['theme', { theme: 'sepia' }],
    ['accent', { accent: 'neon' }],
    ['font', { font: 'comic' }],
    ['grid', { grid: 'list' }],
    ['sort', { sort: 'random' }],
    ['welcome', { welcome: 'x'.repeat(1001) }],
  ])('refuses a bad %s', (field, body) => {
    expect(parse(body)).toMatchObject({ ok: false, field });
  });

  it('keeps line breaks in the welcome note and drops other control characters', () => {
    expect(parse({ welcome: 'Hello\nworld\u0007​' })).toMatchObject({ ok: true, value: { welcome: 'Hello\nworld' } });
  });
});

describe('parseGalleryPatch', () => {
  it('takes only the fields sent', () => {
    expect(parseGalleryPatch({ title: ' New ', accent: 'rose' })).toEqual({ ok: true, value: { title: 'New', accent: 'rose' } });
    expect(parseGalleryPatch({ access: 'link' })).toEqual({ ok: true, value: { access: 'link', password: null } });
    expect(parseGalleryPatch({ clientEmail: '' })).toEqual({ ok: true, value: { clientEmail: null } });
  });

  it.each([
    ['processing', { processing: {} }],
    ['purpose', { purpose: 'sharing' }],
    ['display', { display: { longEdge: 2048, quality: 80 } }],
    ['watermark', { watermark: false }],
    ['slug', { slug: '-bad' }],
    ['slugBase', { slugBase: '' }],
    ['password', { access: 'password', password: 'short' }],
    ['body', {}],
    ['body', { unknown: 1 }],
  ])('refuses %s', (field, body) => {
    expect(parseGalleryPatch(body)).toMatchObject({ ok: false, field });
  });
});

describe('client proofing (plan p07 T7.8)', () => {
  it('a new gallery: proofing by purpose with no number, and the studio’s default question', () => {
    expect(parse({})).toMatchObject({
      ok: true,
      value: { proofing: { enabled: null, mode: 'favourites', included: null, notes: true, retouch: true, filenames: false }, identify: 'name' },
    });
    const studio = parseGalleryInput({ title: 'T' }, { ...ctx, defaults: { ...GALLERY_DEFAULTS, identify: 'either' } });
    expect(studio).toMatchObject({ ok: true, value: { identify: 'either' } });
  });

  it('takes the fields sent over the defaults', () => {
    expect(parse({ proofing: { enabled: false, included: 50, filenames: true }, identify: 'none' })).toMatchObject({
      ok: true,
      value: { proofing: { enabled: false, mode: 'favourites', included: 50, notes: true, retouch: true, filenames: true }, identify: 'none' },
    });
    expect(parse({ proofing: { included: null, enabled: null } })).toMatchObject({ ok: true, value: { proofing: { enabled: null, included: null } } });
  });

  it.each([
    ['proofing', { proofing: 'on' }],
    ['proofing.enabled', { proofing: { enabled: 'yes' } }],
    ['proofing.included', { proofing: { included: 0 } }],
    ['proofing.included', { proofing: { included: 5001 } }],
    ['proofing.included', { proofing: { included: 12.5 } }],
    ['proofing.included', { proofing: { included: Number.NaN } }],
    ['proofing.mode', { proofing: { mode: 'stars' } }],
    ['proofing.filenames', { proofing: { filenames: 1 } }],
    ['identify', { identify: 'phone' }],
  ])('refuses %s (%j)', (field, body) => {
    expect(parse(body)).toMatchObject({ ok: false, field });
  });

  it('the bounds of the number included are inclusive (1–5000)', () => {
    expect(parse({ proofing: { included: 1 } })).toMatchObject({ ok: true });
    expect(parse({ proofing: { included: 5000 } })).toMatchObject({ ok: true });
  });

  it('a patch carries only the proofing fields sent (merged by the write); an empty one is nothing to change', () => {
    expect(parseGalleryPatch({ proofing: { included: 40 } })).toEqual({ ok: true, value: { proofing: { included: 40 } } });
    expect(parseGalleryPatch({ proofing: { enabled: true, included: null, filenames: false }, identify: 'email' })).toEqual({
      ok: true,
      value: { proofing: { enabled: true, included: null, filenames: false }, identify: 'email' },
    });
    expect(parseGalleryPatch({ proofing: {} })).toMatchObject({ ok: false, field: 'proofing' });
    expect(parseGalleryPatch({ proofing: { included: -1 } })).toMatchObject({ ok: false, field: 'proofing.included' });
    expect(parseGalleryPatch({ identify: 'x' })).toMatchObject({ ok: false, field: 'identify' });
  });
});

describe('downloads (plan p09 D9.1, D9.11)', () => {
  const studio = (downloads: { selection: DownloadMode; sharing: DownloadMode }) => (body: Record<string, unknown>) =>
    parseGalleryInput({ title: 'T', ...body }, { ...ctx, defaults: { ...GALLERY_DEFAULTS, downloads } });

  it.each([
    ['built-in defaults, selection: by purpose', { selection: 'off', sharing: 'full' }, 'selection', undefined, null],
    ['built-in defaults, sharing: by purpose', { selection: 'off', sharing: 'full' }, 'sharing', undefined, null],
    ['a studio default that differs is copied', { selection: 'web', sharing: 'full' }, 'selection', undefined, 'web'],
    ['a studio default that differs is copied (sharing)', { selection: 'off', sharing: 'off' }, 'sharing', undefined, 'off'],
    ['null asks for the default too', { selection: 'after', sharing: 'full' }, 'selection', { mode: null }, 'after'],
    ['a choice wins over the default', { selection: 'web', sharing: 'full' }, 'selection', { mode: 'off' }, 'off'],
    ['a choice equal to the built-in stays explicit', { selection: 'off', sharing: 'full' }, 'sharing', { mode: 'full' }, 'full'],
  ] as const)('%s', (_name, defaults, purpose, downloads, mode) => {
    expect(studio(defaults)({ purpose, ...(downloads === undefined ? {} : { downloads }) })).toMatchObject({ ok: true, value: { downloads: { mode } } });
  });

  it('a PIN is four digits, or none', () => {
    expect(parse({})).toMatchObject({ ok: true, value: { downloadPin: null } });
    expect(parse({ downloadPin: null })).toMatchObject({ ok: true, value: { downloadPin: null } });
    expect(parse({ downloadPin: '' })).toMatchObject({ ok: true, value: { downloadPin: null } });
    expect(parse({ downloadPin: ' 0472 ' })).toMatchObject({ ok: true, value: { downloadPin: '0472' } });
  });

  it.each([
    ['downloads.mode', { downloads: 'full' }],
    ['downloads.mode', { downloads: {} }],
    ['downloads.mode', { downloads: { mode: 'zip' } }],
    ['downloadPin', { downloadPin: '123' }],
    ['downloadPin', { downloadPin: '12345' }],
    ['downloadPin', { downloadPin: 'abcd' }],
    ['downloadPin', { downloadPin: 1234 }],
  ])('refuses %s (%j)', (field, body) => {
    expect(parse(body)).toMatchObject({ ok: false, field });
  });

  it('a patch sets a mode or goes back to by purpose; the PIN is not patched here', () => {
    expect(parseGalleryPatch({ downloads: { mode: 'web' } })).toEqual({ ok: true, value: { downloads: { mode: 'web' } } });
    expect(parseGalleryPatch({ downloads: { mode: null } })).toEqual({ ok: true, value: { downloads: { mode: null } } });
    expect(parseGalleryPatch({ downloads: { mode: 'zip' } })).toMatchObject({ ok: false, field: 'downloads.mode' });
    expect(parseGalleryPatch({ downloadPin: '1234' })).toMatchObject({ ok: false, field: 'body' });
  });
});
