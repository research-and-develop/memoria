/**
 * A gallery's `settings` JSON (plan p05, D5.10): its processing profile (D5.4), look and order.
 *
 * IMPORT-FREE (no import at all, not even a type): `worker.ts` reaches it on the gallery path (plan
 * p06 D6.6, guard `edge-graph`), the relay through the purge, the browser through the manager. So the
 * registries it would check against (accent swatches, font pairings) are NOT imported: ids are checked
 * by shape here and resolved by the registry where they are used (an unknown one falls back to the
 * default there). gallerySettings.test.ts pins the defaults to Phase 4's.
 *
 * `parseGallerySettings` never throws: an invalid or missing field reads as its default and is named
 * in `invalid`, for the caller to log (a stored setting never breaks a gallery).
 */

export type GalleryTheme = 'light' | 'dark' | 'auto';
export type GalleryGrid = 'masonry' | 'justified' | 'square';
/** `custom`: the photographer's own order, by drag (plan p05 T5.13; keys in `orderKeys.ts`). */
export type GallerySort = 'filename' | 'taken' | 'custom';
export type ProcessingSize = { longEdge: number; quality: number };

/**
 * The processing profile (D5.4): what each upload produces. `watermark` is the WHOLE Phase 4
 * `Watermark` object (image or text, with its placement) as it was at creation, or null for none;
 * this module keeps any object with a `kind` of `image` or `text` and leaves the full check to
 * `parseWatermarkInput` where it is used. `ext` is the derivatives' preferred encoding (the browser
 * falls back to JPEG when it cannot encode WebP). `id` (plan p05 M5, D5.30): 8 of `[a-z2-9]`, new on every
 * profile (creation, `switchProcessingStatements`), copied into each upload's `photos.processing`, so the
 * photos made with another profile are found by one string comparison; a gallery made before M5 has none.
 */
export type Processing = {
  id?: string;
  display: ProcessingSize;
  thumb: ProcessingSize;
  watermark: Record<string, unknown> | null;
  ext: 'webp';
};

/** How a client chooses (plan p07 D7.2): hearts, or approve/reject (D7.18). */
export type ProofingMode = 'favourites' | 'approval';

/**
 * Proofing (plan p07 D7.2). `enabled: null` = by purpose (on for selection galleries, off for sharing
 * ones: `proofingOn`); `included` = the number of photos included, or null for none.
 */
export type Proofing = {
  enabled: boolean | null;
  mode: ProofingMode;
  included: number | null;
  notes: boolean;
  retouch: boolean;
  filenames: boolean;
};

/**
 * What a visitor is asked before their first heart or download (plan p07 D7.23, shared with Phase 9):
 * nothing, a name (email optional), an email (name optional), or one *Email or name* box.
 */
export type VisitorIdentify = 'none' | 'name' | 'email' | 'either';

/**
 * What a visitor may download (plan p09 D9.1): nothing, the web-size copy, full resolution (only on a
 * sharing gallery; web on a selection one), or after delivery (full once the purpose is sharing).
 */
export type DownloadMode = 'off' | 'web' | 'full' | 'after';

/** Downloads (plan p09 D9.1): `mode: null` = by purpose (`downloadMode`). The PIN is a sealed column, never here. */
export type Downloads = { mode: DownloadMode | null };

export type GallerySettings = {
  processing: Processing;
  theme: GalleryTheme;
  /** A swatch id (packages/ui/theme/gallery.mjs `SWATCHES`). */
  accent: string;
  /** A pairing id (packages/ui/theme/galleryFonts.mjs `PAIRINGS`). */
  font: string;
  grid: GalleryGrid;
  sort: GallerySort;
  /** Plain text shown under the cover (never HTML). */
  welcome: string;
  proofing: Proofing;
  identify: VisitorIdentify;
  downloads: Downloads;
};

export const GALLERY_THEME_IDS: readonly GalleryTheme[] = ['light', 'dark', 'auto'];
export const GALLERY_GRIDS: readonly GalleryGrid[] = ['masonry', 'justified', 'square'];
export const GALLERY_SORTS: readonly GallerySort[] = ['filename', 'taken', 'custom'];
export const WELCOME_MAX = 1000;
export const PROOFING_MODES: readonly ProofingMode[] = ['favourites', 'approval'];
export const VISITOR_IDENTIFY: readonly VisitorIdentify[] = ['none', 'name', 'email', 'either'];
export const DOWNLOAD_MODES: readonly DownloadMode[] = ['off', 'web', 'full', 'after'];
/** The bounds of `proofing.included` (D7.2). */
export const INCLUDED_BOUNDS = [1, 5000] as const;
/** Phase 4's bounds of a generated size (LONG_EDGE_MIN/MAX, QUALITY_MIN/MAX): pinned by the test. */
export const SIZE_BOUNDS = { longEdge: [400, 4096], quality: [40, 95] } as const;

/** The defaults (= Phase 4's built-in branding and the selection sizes; pinned by the test). */
export const DEFAULT_GALLERY_SETTINGS: GallerySettings = {
  processing: { display: { longEdge: 1600, quality: 75 }, thumb: { longEdge: 800, quality: 70 }, watermark: null, ext: 'webp' },
  theme: 'auto',
  accent: 'pine',
  font: 'classic',
  grid: 'masonry',
  sort: 'filename',
  welcome: '',
  proofing: { enabled: null, mode: 'favourites', included: null, notes: true, retouch: true, filenames: false },
  identify: 'name',
  downloads: { mode: null },
};

/** The download mode in force (D9.1): the explicit one, else by purpose (selection → off, sharing → full). */
export function downloadMode(settings: Pick<GallerySettings, 'downloads'>, purpose: 'selection' | 'sharing'): DownloadMode {
  return settings.downloads.mode ?? (purpose === 'sharing' ? 'full' : 'off');
}

/** Whether a gallery takes hearts (D7.2): the explicit switch, else by purpose. */
export function proofingOn(settings: Pick<GallerySettings, 'proofing'>, purpose: 'selection' | 'sharing'): boolean {
  return settings.proofing.enabled ?? purpose === 'selection';
}

const ID_RE = /^[a-z][a-z0-9-]{0,31}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isIntIn = (value: unknown, [min, max]: readonly [number, number]): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

function parseSize(value: unknown): ProcessingSize | null {
  if (!isRecord(value)) return null;
  const { longEdge, quality } = value;
  return isIntIn(longEdge, SIZE_BOUNDS.longEdge) && isIntIn(quality, SIZE_BOUNDS.quality) ? { longEdge, quality } : null;
}

/** Field by field: an invalid field reads as its default and is named `proofing.<field>`. */
function parseProofing(value: unknown, invalid: string[]): Proofing {
  const d = DEFAULT_GALLERY_SETTINGS.proofing;
  if (value === undefined) return d;
  if (!isRecord(value)) {
    invalid.push('proofing');
    return d;
  }
  const field = <K extends keyof Proofing>(key: K, ok: (v: unknown) => boolean): Proofing[K] => {
    const v = value[key];
    if (v === undefined) return d[key];
    if (ok(v)) return v as Proofing[K];
    invalid.push(`proofing.${key}`);
    return d[key];
  };
  const isBool = (v: unknown) => typeof v === 'boolean';
  return {
    enabled: field('enabled', (v) => v === null || isBool(v)),
    mode: field('mode', (v) => typeof v === 'string' && (PROOFING_MODES as readonly string[]).includes(v)),
    included: field('included', (v) => v === null || isIntIn(v, INCLUDED_BOUNDS)),
    notes: field('notes', isBool),
    retouch: field('retouch', isBool),
    filenames: field('filenames', isBool),
  };
}

function parseDownloads(value: unknown, invalid: string[]): Downloads {
  const d = DEFAULT_GALLERY_SETTINGS.downloads;
  if (value === undefined) return d;
  if (!isRecord(value)) {
    invalid.push('downloads');
    return d;
  }
  const mode = value.mode;
  if (mode === undefined || mode === null) return { mode: null };
  if (typeof mode === 'string' && (DOWNLOAD_MODES as readonly string[]).includes(mode)) return { mode: mode as DownloadMode };
  invalid.push('downloads.mode');
  return d;
}

const PROFILE_ID_RE = /^[a-z2-9]{8}$/;

/** A bad `id` alone is dropped (`processing.id`): the sizes and watermark still say what was made. */
function parseProcessing(value: unknown, invalid: string[]): Processing | null {
  if (!isRecord(value)) return null;
  const display = parseSize(value.display);
  const thumb = parseSize(value.thumb);
  if (!display || !thumb) return null;
  const wm = value.watermark;
  const watermark = isRecord(wm) && (wm.kind === 'image' || wm.kind === 'text') ? wm : null;
  if (wm !== null && wm !== undefined && !watermark) return null;
  const id = value.id;
  if (id !== undefined && !(typeof id === 'string' && PROFILE_ID_RE.test(id))) invalid.push('processing.id');
  return { ...(typeof id === 'string' && PROFILE_ID_RE.test(id) ? { id } : {}), display, thumb, watermark, ext: 'webp' };
}

export function parseGallerySettings(json: unknown): { value: GallerySettings; invalid: string[] } {
  let input: unknown = json;
  if (typeof json === 'string') {
    try {
      input = JSON.parse(json);
    } catch {
      input = null;
    }
  }
  const invalid: string[] = [];
  const source = isRecord(input) ? input : {};
  if (!isRecord(input)) invalid.push('settings');
  const d = DEFAULT_GALLERY_SETTINGS;

  const pick = <T>(field: keyof GallerySettings, ok: (v: unknown) => v is T, fallback: T): T => {
    const value = source[field];
    if (value === undefined) return fallback;
    if (ok(value)) return value;
    invalid.push(field);
    return fallback;
  };
  const oneOf =
    <T extends string>(list: readonly T[]) =>
    (v: unknown): v is T =>
      typeof v === 'string' && (list as readonly string[]).includes(v);
  const isId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);
  const isWelcome = (v: unknown): v is string => typeof v === 'string' && v.length <= WELCOME_MAX;

  let processing = d.processing;
  if (source.processing !== undefined) {
    const parsed = parseProcessing(source.processing, invalid);
    if (parsed) processing = parsed;
    else invalid.push('processing');
  }
  return {
    value: {
      processing,
      theme: pick('theme', oneOf(GALLERY_THEME_IDS), d.theme),
      accent: pick('accent', isId, d.accent),
      font: pick('font', isId, d.font),
      grid: pick('grid', oneOf(GALLERY_GRIDS), d.grid),
      sort: pick('sort', oneOf(GALLERY_SORTS), d.sort),
      welcome: pick('welcome', isWelcome, d.welcome),
      proofing: parseProofing(source.proofing, invalid),
      identify: pick('identify', oneOf(VISITOR_IDENTIFY), d.identify),
      downloads: parseDownloads(source.downloads, invalid),
    },
    invalid,
  };
}
