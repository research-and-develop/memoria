import type { AccessMode, GalleryDefaults, Purpose, Size } from '@/lib/settings/parseGalleryDefaultsInput';
import type { PresetSettings } from '@/lib/settings/presets';

import type { GalleryGrid, GallerySort, GalleryTheme } from './gallerySettings';

/**
 * The choices New gallery starts with (plan p05 T5.10, Open question 13): the studio's defaults and
 * branding, with a preset's non-null fields laid over them. Pure. Never a title, date, client or
 * password: a preset holds none (Phase 4 D4.19), and the form keeps those as typed.
 */
export type GalleryChoices = {
  purpose: Purpose;
  access: AccessMode;
  /** The display size per purpose (the one for the chosen purpose is sent). */
  display: Record<Purpose, Size>;
  thumb: Size;
  watermark: boolean;
  theme: GalleryTheme;
  accent: string;
  font: string;
  grid: GalleryGrid;
  sort: GallerySort;
  welcome: string;
};

/** Whether a gallery of this purpose is watermarked by default: selection only, when a watermark exists. */
const watermarkFor = (purpose: Purpose, defaults: GalleryDefaults, hasWatermark: boolean) => hasWatermark && purpose === 'selection' && defaults.watermarkSelection;

/** The studio's defaults and branding as New gallery's choices. */
export function defaultChoices(defaults: GalleryDefaults, branding: { theme: GalleryTheme; accent: string; font: string; grid: GalleryGrid }, hasWatermark: boolean): GalleryChoices {
  return {
    purpose: defaults.purpose,
    access: defaults.access,
    display: { ...defaults.display },
    thumb: defaults.thumb,
    watermark: watermarkFor(defaults.purpose, defaults, hasWatermark),
    theme: branding.theme,
    accent: branding.accent,
    font: branding.font,
    grid: branding.grid,
    sort: 'filename',
    welcome: '',
  };
}

/**
 * A preset over the defaults: each non-null field replaces the default. A preset's display size is
 * for its own purpose (else the default purpose's). The watermark stays off while the studio has none,
 * whatever the preset says; a preset without a watermark choice follows the purpose's default.
 */
export function applyPreset(base: GalleryChoices, preset: PresetSettings, ctx: { defaults: GalleryDefaults; hasWatermark: boolean }): GalleryChoices {
  const purpose = preset.purpose ?? base.purpose;
  const display = preset.display ? { ...base.display, [purpose]: preset.display } : base.display;
  const watermark = ctx.hasWatermark && (preset.watermark ?? watermarkFor(purpose, ctx.defaults, ctx.hasWatermark));
  return {
    purpose,
    access: preset.access ?? base.access,
    display,
    thumb: preset.thumb ?? base.thumb,
    watermark,
    theme: preset.theme ?? base.theme,
    accent: preset.accent ?? base.accent,
    font: preset.font ?? base.font,
    grid: preset.grid ?? base.grid,
    sort: preset.sort ?? base.sort,
    welcome: preset.welcome ?? base.welcome,
  };
}
