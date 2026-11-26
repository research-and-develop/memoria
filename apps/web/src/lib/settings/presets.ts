import { SWATCHES } from '@repo/ui/theme/gallery';
import { PAIRINGS } from '@repo/ui/theme/galleryFonts';

import { GALLERY_GRIDS, GALLERY_SORTS, GALLERY_THEME_IDS, WELCOME_MAX, type GalleryGrid, type GallerySort, type GalleryTheme } from '@/lib/galleries/gallerySettings';

import { ACCESS_MODES, LONG_EDGE_MAX, LONG_EDGE_MIN, PURPOSES, QUALITY_MAX, QUALITY_MIN, type AccessMode, type Purpose, type Size } from './parseGalleryDefaultsInput';

/**
 * Gallery presets (plan p04 T4.9, D4.19): named sets of New gallery choices. Pure: the routes, the
 * forms and Phase 5's picker (T5.10) share it.
 *
 * - **Built-ins live here, in code** (like the accent and font registries), with stable ids
 *   (`builtin:wedding`): they improve without a migration and cannot be renamed or deleted. The
 *   `presets` table holds only the studio's own (UUIDs).
 * - **Every field may be null = the studio's default at creation** (Settings → Branding / →
 *   Galleries), so a preset changes only what it is about.
 * - **A preset holds choices only**: never a password, a watermark image, a title, a date, a client or
 *   a slug (a new gallery snapshots the studio's current watermark, D4.3). Unknown fields are ignored,
 *   never refused: a later phase adds its own (Phase 7: `proofing`).
 */
export type PresetSettings = {
  purpose: Purpose | null;
  /** Link or password; the password itself is chosen per gallery, never stored here. */
  access: AccessMode | null;
  /** The display copy of the preset's purpose. */
  display: Size | null;
  thumb: Size | null;
  /** Watermark the previews (selection galleries); the image is the studio's at creation. */
  watermark: boolean | null;
  theme: GalleryTheme | null;
  accent: string | null;
  font: string | null;
  grid: GalleryGrid | null;
  sort: GallerySort | null;
  /** Plain text under the cover (never HTML). */
  welcome: string | null;
};

export type PresetField = keyof PresetSettings;
export const PRESET_FIELDS: readonly PresetField[] = ['purpose', 'access', 'display', 'thumb', 'watermark', 'theme', 'accent', 'font', 'grid', 'sort', 'welcome'];

export const EMPTY_PRESET: PresetSettings = Object.freeze({
  purpose: null,
  access: null,
  display: null,
  thumb: null,
  watermark: null,
  theme: null,
  accent: null,
  font: null,
  grid: null,
  sort: null,
  welcome: null,
}) as PresetSettings;

export type BuiltinPreset = { id: `builtin:${string}`; name: string; builtin: true; settings: PresetSettings };

const builtin = (slug: string, name: string, settings: Partial<PresetSettings>): BuiltinPreset =>
  Object.freeze({ id: `builtin:${slug}` as const, name, builtin: true as const, settings: Object.freeze({ ...EMPTY_PRESET, ...settings }) });

/** The built-ins, in picker order (Open question 9b). No colour, font or size is imposed. */
export const BUILTIN_PRESETS: readonly BuiltinPreset[] = Object.freeze([
  builtin('wedding', 'Wedding', { purpose: 'selection', access: 'link', watermark: true, grid: 'justified', sort: 'filename' }),
  builtin('portrait', 'Portrait', { purpose: 'selection', access: 'password', watermark: true, grid: 'masonry' }),
  builtin('event', 'Event', { purpose: 'sharing', access: 'link', watermark: false, grid: 'justified', sort: 'taken' }),
  builtin('newborn', 'Newborn', { purpose: 'selection', access: 'password', watermark: true, grid: 'masonry', theme: 'light' }),
  builtin('commercial', 'Commercial', { purpose: 'sharing', access: 'password', watermark: false, grid: 'square', theme: 'light' }),
  builtin('blank', 'Blank', {}),
]);

export const isBuiltinPresetId = (id: string): boolean => BUILTIN_PRESETS.some((p) => p.id === id);
export const builtinPreset = (id: string): BuiltinPreset | null => BUILTIN_PRESETS.find((p) => p.id === id) ?? null;

export const PRESET_NAME_MAX = 60;
const INVISIBLE_RE = /[\p{Cc}\p{Cf}]/u;

/** A preset's name: trimmed, 1–60 characters, visible, and not a built-in's (whatever its case). */
export function parsePresetName(value: unknown): { ok: true; value: string } | { ok: false; message: string } {
  if (typeof value !== 'string') return { ok: false, message: 'Enter a name for the preset.' };
  const name = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!name) return { ok: false, message: 'Enter a name for the preset.' };
  if ([...name].length > PRESET_NAME_MAX) return { ok: false, message: `Keep the name to ${PRESET_NAME_MAX} characters.` };
  if (INVISIBLE_RE.test(name)) return { ok: false, message: 'Remove the invisible or control characters from the name.' };
  if (BUILTIN_PRESETS.some((p) => p.name.toLowerCase() === name.toLowerCase())) return { ok: false, message: 'A built-in preset has this name. Choose another.' };
  return { ok: true, value: name };
}

/** The name of the studio's copy when a built-in is edited without a new name: "Wedding (custom)". */
export const customCopyName = (name: string): string => `${[...name].slice(0, PRESET_NAME_MAX - 9).join('')} (custom)`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isInt = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const oneOf =
  <T extends string>(allowed: readonly T[]) =>
  (value: unknown): value is T =>
    typeof value === 'string' && (allowed as readonly string[]).includes(value);
const isSize = (value: unknown): value is Size => isRecord(value) && isInt(value.longEdge, LONG_EDGE_MIN, LONG_EDGE_MAX) && isInt(value.quality, QUALITY_MIN, QUALITY_MAX);
const isWelcome = (value: unknown): value is string => typeof value === 'string' && value.length <= WELCOME_MAX && !/[\p{Cf}]/u.test(value);

const CHECKS: { [K in PresetField]: { valid: (value: unknown) => boolean; message: string } } = {
  purpose: { valid: oneOf(PURPOSES), message: 'Choose selection or sharing.' },
  access: { valid: oneOf(ACCESS_MODES), message: 'Choose link or password.' },
  display: { valid: isSize, message: `A size is ${LONG_EDGE_MIN}–${LONG_EDGE_MAX} px at quality ${QUALITY_MIN}–${QUALITY_MAX}.` },
  thumb: { valid: isSize, message: `A size is ${LONG_EDGE_MIN}–${LONG_EDGE_MAX} px at quality ${QUALITY_MIN}–${QUALITY_MAX}.` },
  watermark: { valid: (v) => typeof v === 'boolean', message: 'Choose whether to watermark.' },
  theme: { valid: oneOf(GALLERY_THEME_IDS), message: 'Choose light, dark or auto.' },
  accent: { valid: oneOf(SWATCHES.map((s) => s.id)), message: 'Choose one of the accent colours.' },
  font: { valid: oneOf(PAIRINGS.map((p) => p.id)), message: 'Choose one of the typography pairings.' },
  grid: { valid: oneOf(GALLERY_GRIDS), message: 'Choose masonry, justified or square.' },
  sort: { valid: oneOf(GALLERY_SORTS), message: 'Choose filename, capture time or custom order.' },
  welcome: { valid: isWelcome, message: `Keep the welcome note to ${WELCOME_MAX} characters of plain text.` },
};

/**
 * A preset's choices. Missing or null = the studio default; unknown fields (a later phase's, or a
 * `password` someone sent) are dropped, never stored. `stored`: a saved preset is being read, and a
 * field that no longer passes (a removed swatch) reads as null; typed input with one is refused.
 */
export function parsePresetSettings(value: unknown, opts: { stored?: boolean } = {}): { ok: true; value: PresetSettings } | { ok: false; field: PresetField; message: string } {
  const input = isRecord(value) ? value : {};
  const settings: PresetSettings = { ...EMPTY_PRESET };
  for (const field of PRESET_FIELDS) {
    const raw = input[field];
    if (raw === undefined || raw === null) continue;
    if (CHECKS[field].valid(raw)) (settings as Record<PresetField, unknown>)[field] = raw;
    else if (!opts.stored) return { ok: false, field, message: CHECKS[field].message };
  }
  return { ok: true, value: settings };
}

const LABELS: { [K in PresetField]?: (value: NonNullable<PresetSettings[K]>) => string } = {
  purpose: (v) => (v === 'selection' ? 'Selection' : 'Sharing'),
  access: (v) => (v === 'password' ? 'Password' : 'Link'),
  watermark: (v) => (v ? 'Watermarked' : 'No watermark'),
  theme: (v) => ({ light: 'Light', dark: 'Dark', auto: 'Auto theme' })[v],
  grid: (v) => ({ masonry: 'Masonry', justified: 'Justified', square: 'Square' })[v],
  sort: (v) => (v === 'taken' ? 'Capture-time order' : v === 'custom' ? 'Custom order' : 'Filename order'),
};

/** A short summary for a list ("Selection · Password · Watermarked · Masonry"); unset fields are not named. */
export function presetSummary(settings: PresetSettings): string {
  const parts = PRESET_FIELDS.flatMap((field) => {
    const label = LABELS[field] as ((value: unknown) => string) | undefined;
    const value = settings[field];
    return label && value !== null ? [label(value)] : [];
  });
  if (settings.accent) parts.push(`${SWATCHES.find((s) => s.id === settings.accent)?.label ?? settings.accent} accent`);
  if (settings.font) parts.push(PAIRINGS.find((p) => p.id === settings.font)?.label ?? settings.font);
  if (settings.display || settings.thumb) parts.push('Own sizes');
  if (settings.welcome) parts.push('Welcome note');
  return parts.length > 0 ? parts.join(' · ') : 'The studio defaults';
}
