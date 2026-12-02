import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DEFAULT_ACCENT, GALLERY_THEMES } from '@repo/ui/theme/gallery';
import { DEFAULT_PAIRING } from '@repo/ui/theme/galleryFonts';

import { BRANDING_DEFAULTS, GRID_STYLES } from '@/lib/settings/parseBrandingInput';
import { GALLERY_DEFAULTS, LONG_EDGE_MAX, LONG_EDGE_MIN, QUALITY_MAX, QUALITY_MIN } from '@/lib/settings/parseGalleryDefaultsInput';

import { DEFAULT_GALLERY_SETTINGS, downloadMode, GALLERY_GRIDS, GALLERY_THEME_IDS, parseGallerySettings, proofingOn, SIZE_BOUNDS } from './gallerySettings';

describe('gallerySettings', () => {
  it('has no imports at all (worker.ts and the relay reach it)', () => {
    const source = readFileSync(new URL('./gallerySettings.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(|\bimport\(/);
  });

  it('keeps its copies of the Phase 4 values in step', () => {
    expect(DEFAULT_GALLERY_SETTINGS.processing.display).toEqual(GALLERY_DEFAULTS.display.selection);
    expect(DEFAULT_GALLERY_SETTINGS.processing.thumb).toEqual(GALLERY_DEFAULTS.thumb);
    expect(SIZE_BOUNDS).toEqual({ longEdge: [LONG_EDGE_MIN, LONG_EDGE_MAX], quality: [QUALITY_MIN, QUALITY_MAX] });
    expect([DEFAULT_GALLERY_SETTINGS.accent, DEFAULT_GALLERY_SETTINGS.font]).toEqual([DEFAULT_ACCENT, DEFAULT_PAIRING]);
    expect([DEFAULT_GALLERY_SETTINGS.theme, DEFAULT_GALLERY_SETTINGS.grid]).toEqual([BRANDING_DEFAULTS.theme, BRANDING_DEFAULTS.grid]);
    expect([...GALLERY_THEME_IDS]).toEqual([...GALLERY_THEMES]);
    expect([...GALLERY_GRIDS]).toEqual([...GRID_STYLES]);
  });

  it('reads an empty object as the defaults, with nothing invalid', () => {
    expect(parseGallerySettings({})).toEqual({ value: DEFAULT_GALLERY_SETTINGS, invalid: [] });
    expect(parseGallerySettings('{"sort":"taken"}').value.sort).toBe('taken');
  });

  it.each([
    ['theme', { theme: 'sepia' }],
    ['accent', { accent: 'Not An Id' }],
    ['font', { font: 42 }],
    ['grid', { grid: 'grid' }],
    ['sort', { sort: 'random' }],
    ['welcome', { welcome: 'x'.repeat(1001) }],
    ['identify', { identify: 'phone' }],
    ['proofing', { proofing: 'on' }],
    ['downloads', { downloads: 'full' }],
    ['processing', { processing: { display: { longEdge: 100, quality: 75 }, thumb: { longEdge: 800, quality: 70 } } }],
    ['processing', { processing: { display: { longEdge: 1600, quality: 75 }, thumb: { longEdge: 800, quality: 70 }, watermark: 'yes' } }],
  ])('an invalid %s reads as its default and is reported', (field, settings) => {
    const { value, invalid } = parseGallerySettings(settings);
    expect(invalid).toEqual([field]);
    const key = field as keyof typeof value;
    expect(value[key]).toEqual(DEFAULT_GALLERY_SETTINGS[key]);
  });

  it('keeps a profile id of 8 [a-z2-9] (plan p05 M5, D5.30); drops a bad one and reports it, keeping the sizes', () => {
    const sizes = { display: { longEdge: 2048, quality: 82 }, thumb: { longEdge: 800, quality: 70 }, watermark: null, ext: 'webp' };
    expect(parseGallerySettings({ processing: { id: 'abcd2345', ...sizes } }).value.processing).toEqual({ id: 'abcd2345', ...sizes });
    expect(parseGallerySettings({ processing: sizes }).value.processing).toEqual(sizes);
    const bad = parseGallerySettings({ processing: { id: 'ABCD', ...sizes } });
    expect(bad.value.processing).toEqual(sizes);
    expect(bad.invalid).toEqual(['processing.id']);
  });

  it('keeps a watermark snapshot and valid fields, and reports unreadable JSON', () => {
    const watermark = { kind: 'text', text: '© Studio', font: 'sans', ink: 'light', position: 'tiled', size: 20, opacity: 60, margin: 3 };
    const processing = { display: { longEdge: 2048, quality: 82 }, thumb: { longEdge: 800, quality: 70 }, watermark, ext: 'webp' };
    expect(parseGallerySettings({ processing, accent: 'rose', welcome: 'Hello' }).value).toMatchObject({ processing, accent: 'rose', welcome: 'Hello' });
    expect(parseGallerySettings('not json').invalid).toEqual(['settings']);
  });
});

describe('gallerySettings: proofing (plan p07 D7.2, D7.23)', () => {
  it('defaults: by purpose, hearts, no number, notes and retouch on, filenames off; asks a name', () => {
    expect(DEFAULT_GALLERY_SETTINGS.proofing).toEqual({ enabled: null, mode: 'favourites', included: null, notes: true, retouch: true, filenames: false });
    expect(DEFAULT_GALLERY_SETTINGS.identify).toBe('name');
  });

  it.each([
    [null, 'selection', true],
    [null, 'sharing', false],
    [true, 'sharing', true],
    [false, 'selection', false],
  ] as const)('enabled %s on a %s gallery → proofing on: %s', (enabled, purpose, on) => {
    expect(proofingOn({ proofing: { ...DEFAULT_GALLERY_SETTINGS.proofing, enabled } }, purpose)).toBe(on);
  });

  it('keeps valid fields', () => {
    const proofing = { enabled: true, mode: 'approval', included: 50, notes: false, retouch: false, filenames: true };
    expect(parseGallerySettings({ proofing, identify: 'either' })).toEqual({ value: { ...DEFAULT_GALLERY_SETTINGS, proofing, identify: 'either' }, invalid: [] });
  });

  it.each([
    ['enabled', 'yes'],
    ['mode', 'stars'],
    ['included', 0],
    ['included', 5001],
    ['included', 2.5],
    ['notes', 1],
    ['retouch', null],
    ['filenames', 'true'],
  ])('an invalid proofing.%s (%j) reads as its default, the other fields kept', (field, bad) => {
    const { value, invalid } = parseGallerySettings({ proofing: { included: 12, [field]: bad } });
    expect(invalid).toEqual([`proofing.${field}`]);
    const key = field as keyof typeof value.proofing;
    expect(value.proofing[key]).toEqual(DEFAULT_GALLERY_SETTINGS.proofing[key]);
    if (field !== 'included') expect(value.proofing.included).toBe(12);
  });
});

describe('gallerySettings: downloads (plan p09 D9.1)', () => {
  it.each([
    [null, 'selection', 'off'],
    [null, 'sharing', 'full'],
    ['web', 'selection', 'web'],
    ['after', 'sharing', 'after'],
    ['off', 'sharing', 'off'],
  ] as const)('mode %s on a %s gallery → %s', (mode, purpose, expected) => {
    expect(downloadMode({ downloads: { mode } }, purpose)).toBe(expected);
  });

  it('reads a valid mode, null and a missing one; an invalid mode reads as by purpose and is reported', () => {
    expect(parseGallerySettings({ downloads: { mode: 'after' } }).value.downloads).toEqual({ mode: 'after' });
    expect(parseGallerySettings({ downloads: { mode: null } })).toMatchObject({ value: { downloads: { mode: null } }, invalid: [] });
    expect(parseGallerySettings({}).value.downloads).toEqual({ mode: null });
    expect(parseGallerySettings({ downloads: { mode: 'zip' } })).toMatchObject({ value: { downloads: { mode: null } }, invalid: ['downloads.mode'] });
  });
});
