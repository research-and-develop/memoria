import { describe, expect, it } from 'vitest';

import { DEFAULT_GALLERY_SETTINGS } from '@/lib/galleries/gallerySettings';

import { BUILTIN_PRESETS, customCopyName, EMPTY_PRESET, isBuiltinPresetId, parsePresetName, parsePresetSettings, PRESET_FIELDS, presetSummary } from './presets';

describe('the built-in presets (code, not rows)', () => {
  it('stable string ids, unique names, in picker order; Blank is every field null', () => {
    expect(BUILTIN_PRESETS.map((p) => p.id)).toEqual(['builtin:wedding', 'builtin:portrait', 'builtin:event', 'builtin:newborn', 'builtin:commercial', 'builtin:blank']);
    expect(new Set(BUILTIN_PRESETS.map((p) => p.name.toLowerCase())).size).toBe(BUILTIN_PRESETS.length);
    expect(BUILTIN_PRESETS.at(-1)!.settings).toEqual(EMPTY_PRESET);
  });

  it('every built-in passes its own parser; none imposes a colour, a font or a size', () => {
    for (const p of BUILTIN_PRESETS) {
      expect(parsePresetSettings(p.settings)).toEqual({ ok: true, value: p.settings });
      expect([p.settings.accent, p.settings.font, p.settings.display, p.settings.thumb]).toEqual([null, null, null, null]);
    }
  });

  it('a built-in id is recognised; a UUID is not one', () => {
    expect(isBuiltinPresetId('builtin:wedding')).toBe(true);
    expect(isBuiltinPresetId('builtin:nope')).toBe(false);
    expect(isBuiltinPresetId('00000000-0000-4000-8000-000000000001')).toBe(false);
  });
});

describe('parsePresetSettings', () => {
  it('missing or null fields are the studio defaults (null)', () => {
    expect(parsePresetSettings(undefined)).toEqual({ ok: true, value: EMPTY_PRESET });
    expect(parsePresetSettings({ purpose: null, grid: 'square' })).toEqual({ ok: true, value: { ...EMPTY_PRESET, grid: 'square' } });
  });

  it('never holds a password, a watermark image or a gallery’s identity: unknown fields are dropped, not refused', () => {
    const sent = {
      purpose: 'selection',
      watermark: true,
      password: 'river-stone-42',
      passwordSealed: 'v1:x',
      watermarkImage: { kind: 'image', key: 'branding/watermarks/x.png' },
      title: 'Maria & Jonas',
      slug: 'maria-jonas',
      clientEmail: 'maria@example.com',
      proofing: { approve: true },
    };
    const parsed = parsePresetSettings(sent);
    expect(parsed).toEqual({ ok: true, value: { ...EMPTY_PRESET, purpose: 'selection', watermark: true } });
    expect(Object.keys(parsed.ok ? parsed.value : {}).sort()).toEqual([...PRESET_FIELDS].sort());
    expect(JSON.stringify(parsed)).not.toMatch(/river-stone|v1:x|branding\/watermarks|maria/);
  });

  it('the watermark is a yes/no: an image object is refused, not stored', () => {
    expect(parsePresetSettings({ watermark: { kind: 'image', key: 'branding/watermarks/x.png' } })).toMatchObject({ ok: false, field: 'watermark' });
  });

  it.each([
    ['purpose', { purpose: 'portfolio' }],
    ['access', { access: 'public' }],
    ['display', { display: { longEdge: 100, quality: 75 } }],
    ['thumb', { thumb: { longEdge: 800, quality: 99 } }],
    ['theme', { theme: 'sepia' }],
    ['accent', { accent: 'neon' }],
    ['font', { font: 'comic' }],
    ['grid', { grid: 'carousel' }],
    ['sort', { sort: 'random' }],
    ['welcome', { welcome: 'x'.repeat(1001) }],
  ])('typed: an invalid %s is refused on its field', (field, input) => {
    expect(parsePresetSettings(input)).toMatchObject({ ok: false, field });
  });

  it('stored: an invalid field (a removed swatch) reads as null, the rest kept', () => {
    expect(parsePresetSettings({ accent: 'gone', grid: 'square' }, { stored: true })).toEqual({ ok: true, value: { ...EMPTY_PRESET, grid: 'square' } });
  });

  it('a preset’s fields match the gallery settings it starts (look and order fields exist there)', () => {
    for (const field of ['theme', 'accent', 'font', 'grid', 'sort', 'welcome'] as const) expect(DEFAULT_GALLERY_SETTINGS).toHaveProperty(field);
  });
});

describe('names', () => {
  it.each([
    ['  Sofia   weddings ', { ok: true, value: 'Sofia weddings' }],
    ['', { ok: false }],
    ['x'.repeat(61), { ok: false }],
    ['wedding', { ok: false }],
    ['Wedding (custom)', { ok: true, value: 'Wedding (custom)' }],
  ])('%j', (input, expected) => {
    expect(parsePresetName(input)).toMatchObject(expected);
  });

  it('a copy is "<name> (custom)", within 60 characters', () => {
    expect(customCopyName('Wedding')).toBe('Wedding (custom)');
    expect([...customCopyName('x'.repeat(60))].length).toBe(60);
  });
});

describe('presetSummary', () => {
  it.each([
    [BUILTIN_PRESETS[0]!.settings, 'Selection · Link · Watermarked · Justified · Filename order'],
    [EMPTY_PRESET, 'The studio defaults'],
    [{ ...EMPTY_PRESET, accent: 'plum', font: 'modern', thumb: { longEdge: 600, quality: 70 } }, 'Plum accent · Modern · Own sizes'],
  ])('%j → %s', (settings, text) => {
    expect(presetSummary(settings)).toBe(text);
  });
});
