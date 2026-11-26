import { describe, expect, it } from 'vitest';

import { BRANDING_DEFAULTS } from '@/lib/settings/parseBrandingInput';
import { GALLERY_DEFAULTS } from '@/lib/settings/parseGalleryDefaultsInput';
import { BUILTIN_PRESETS, EMPTY_PRESET } from '@/lib/settings/presets';

import { applyPreset, defaultChoices } from './presetChoices';

const ctx = { defaults: GALLERY_DEFAULTS, hasWatermark: true };
const base = defaultChoices(GALLERY_DEFAULTS, BRANDING_DEFAULTS, true);
const preset = (id: string) => BUILTIN_PRESETS.find((p) => p.id === id)!.settings;

describe('defaultChoices', () => {
  it('the studio defaults and branding; selection watermarked when a watermark exists', () => {
    expect(base).toMatchObject({ purpose: 'selection', access: 'link', watermark: true, theme: 'auto', accent: 'pine', font: 'classic', grid: 'masonry', sort: 'filename', welcome: '' });
    expect(defaultChoices(GALLERY_DEFAULTS, BRANDING_DEFAULTS, false).watermark).toBe(false);
  });
});

describe('applyPreset', () => {
  it.each([
    ['Blank: exactly the defaults', 'builtin:blank', {}],
    ['Event: sharing, no watermark, justified, capture time', 'builtin:event', { purpose: 'sharing', watermark: false, grid: 'justified', sort: 'taken' }],
    ['Portrait: password access (the password itself is typed in the form)', 'builtin:portrait', { access: 'password', watermark: true }],
    ['Commercial: light, square, sharing, password, no watermark', 'builtin:commercial', { purpose: 'sharing', access: 'password', theme: 'light', grid: 'square', watermark: false }],
  ])('%s', (_label, id, changed) => {
    expect(applyPreset(base, preset(id), ctx)).toEqual({ ...base, ...changed });
  });

  it('a display size applies to the preset’s purpose only', () => {
    const big = { longEdge: 2560, quality: 85 };
    const choices = applyPreset(base, { ...EMPTY_PRESET, purpose: 'sharing', display: big }, ctx);
    expect(choices.display).toEqual({ selection: GALLERY_DEFAULTS.display.selection, sharing: big });
  });

  it('the watermark stays off while the studio has none, whatever the preset says', () => {
    expect(applyPreset(base, { ...EMPTY_PRESET, watermark: true }, { ...ctx, hasWatermark: false }).watermark).toBe(false);
  });

  it('a preset without a watermark choice follows its purpose’s default', () => {
    expect(applyPreset(base, { ...EMPTY_PRESET, purpose: 'sharing' }, ctx).watermark).toBe(false);
  });

  it('look fields and the welcome note come from the preset when set', () => {
    expect(applyPreset(base, { ...EMPTY_PRESET, accent: 'plum', font: 'modern', welcome: 'Hello!' }, ctx)).toMatchObject({ accent: 'plum', font: 'modern', welcome: 'Hello!' });
  });
});
