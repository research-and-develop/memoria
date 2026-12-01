import { describe, expect, it } from 'vitest';

import { DOWNLOAD_MODES_BY_PURPOSE, GALLERY_DEFAULTS, newGalleryDownloadMode, parseGalleryDefaultsInput } from './parseGalleryDefaultsInput';

describe('parseGalleryDefaultsInput', () => {
  it('an empty row is the built-in defaults (owner 2026-11-17: 1600/75, 2048/82, 800/70)', () => {
    expect(parseGalleryDefaultsInput({})).toEqual({ ok: true, value: GALLERY_DEFAULTS });
    expect(GALLERY_DEFAULTS.display).toEqual({ selection: { longEdge: 1600, quality: 75 }, sharing: { longEdge: 2048, quality: 82 } });
    expect(GALLERY_DEFAULTS.thumb).toEqual({ longEdge: 800, quality: 70 });
  });

  it('a partial row keeps the defaults of what it leaves out, per field and per size', () => {
    const parsed = parseGalleryDefaultsInput({ purpose: 'sharing', display: { sharing: { quality: 90 } } });
    expect(parsed).toEqual({
      ok: true,
      value: { ...GALLERY_DEFAULTS, purpose: 'sharing', display: { ...GALLERY_DEFAULTS.display, sharing: { longEdge: 2048, quality: 90 } } },
    });
  });

  it.each([
    [{ display: { selection: { longEdge: 400 } }, thumb: { longEdge: 400 } }, 'display.selection'], // display must exceed thumb
    [{ display: { sharing: { longEdge: 700 } } }, 'display.sharing'], // 700 ≤ thumb 800
    [{ display: { selection: { longEdge: 399 } } }, 'display.selection'],
    [{ display: { selection: { longEdge: 4097 } } }, 'display.selection'],
    [{ display: { selection: { longEdge: 1600.5 } } }, 'display.selection'],
    [{ display: { sharing: { quality: 39 } } }, 'display.sharing'],
    [{ display: { sharing: { quality: 96 } } }, 'display.sharing'],
    [{ thumb: { quality: '70' } }, 'thumb'],
    [{ purpose: 'archive' }, 'purpose'],
    [{ watermarkSelection: 'yes' }, 'watermarkSelection'],
    [{ access: 'invited' }, 'access'], // cut (owner, 2026-11-17)
    [{ delivery: 'cdn' }, 'delivery'],
  ])('%j is refused on %s', (input, field) => {
    expect(parseGalleryDefaultsInput(input)).toMatchObject({ ok: false, field });
  });

  it('the bounds are inclusive (400–4096 px, quality 40–95)', () => {
    const edges = { display: { selection: { longEdge: 4096, quality: 95 }, sharing: { longEdge: 4096, quality: 40 } }, thumb: { longEdge: 400, quality: 40 } };
    expect(parseGalleryDefaultsInput(edges)).toMatchObject({ ok: true, value: edges });
  });

  it('protected delivery is a choice from Phase 6 M2 (D6.22, lifting D4.13)', () => {
    expect(parseGalleryDefaultsInput({ delivery: 'protected' })).toMatchObject({ ok: true, value: { delivery: 'protected' } });
  });

  it('what visitors are asked (plan p07 D7.23): name by default, one of four, else refused', () => {
    expect(GALLERY_DEFAULTS.identify).toBe('name');
    for (const identify of ['none', 'name', 'email', 'either']) {
      expect(parseGalleryDefaultsInput({ identify })).toMatchObject({ ok: true, value: { identify } });
    }
    expect(parseGalleryDefaultsInput({ identify: 'phone' })).toMatchObject({ ok: false, field: 'identify' });
  });

  it('downloads per purpose (plan p09 D9.1): selection off, sharing full; a purpose takes only its own modes', () => {
    expect(GALLERY_DEFAULTS.downloads).toEqual({ selection: 'off', sharing: 'full' });
    expect(parseGalleryDefaultsInput({ downloads: { selection: 'after' } })).toMatchObject({ ok: true, value: { downloads: { selection: 'after', sharing: 'full' } } });
    for (const selection of DOWNLOAD_MODES_BY_PURPOSE.selection) expect(parseGalleryDefaultsInput({ downloads: { selection } })).toMatchObject({ ok: true });
    for (const sharing of DOWNLOAD_MODES_BY_PURPOSE.sharing) expect(parseGalleryDefaultsInput({ downloads: { sharing } })).toMatchObject({ ok: true });
    expect(parseGalleryDefaultsInput({ downloads: { selection: 'full' } })).toMatchObject({ ok: false, field: 'downloads.selection' });
    expect(parseGalleryDefaultsInput({ downloads: { sharing: 'after' } })).toMatchObject({ ok: false, field: 'downloads.sharing' });
    expect(parseGalleryDefaultsInput({ downloads: { sharing: null } })).toMatchObject({ ok: false, field: 'downloads.sharing' });
  });

  it.each([
    [{ selection: 'off', sharing: 'full' }, 'selection', null, null],
    [{ selection: 'off', sharing: 'full' }, 'sharing', null, null],
    [{ selection: 'web', sharing: 'full' }, 'selection', null, 'web'],
    [{ selection: 'off', sharing: 'web' }, 'sharing', null, 'web'],
    [{ selection: 'web', sharing: 'web' }, 'selection', 'after', 'after'],
  ] as const)('newGalleryDownloadMode(%j, %s, %s) = %s', (defaults, purpose, chosen, mode) => {
    expect(newGalleryDownloadMode(defaults, purpose, chosen)).toBe(mode);
  });
});
