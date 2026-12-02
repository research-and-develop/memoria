import type { DownloadMode, GalleryGrid, GallerySort, GalleryTheme, VisitorIdentify } from '@/lib/galleries/gallerySettings';
import type { Size } from '@/lib/settings/parseGalleryDefaultsInput';

/**
 * The New gallery form's draft (plan p05 T5.13): what the photographer typed, kept in this browser's
 * localStorage so a closed tab or a reload does not lose it, and offered back (never restored
 * unasked: the studio's defaults or presets may have changed since). **The password and the download
 * PIN are never stored** (only whether a PIN was wanted): `DraftFields` has no such field and `writeDraft` copies the known keys only. Dropped after
 * 7 days, on Create and on Discard. Per browser, per studio (one admin).
 *
 * Every storage access is wrapped: a private window, a full quota or blocked storage makes the draft
 * silently absent, never an error. Pure apart from the `Storage` it is handed.
 */

export const DRAFT_KEY = 'memoria:new-gallery-draft:v1';
export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Saved this long after the last change. */
export const DRAFT_SAVE_DELAY_MS = 500;

export type DraftFields = {
  title: string;
  shootDate: string;
  clientName: string;
  clientEmail: string;
  slugBase: string | null;
  purpose: 'selection' | 'sharing';
  access: 'link' | 'password';
  /** Kept (plan p06 D6.22): a restored draft must not fall back to public links behind the photographer's back. */
  delivery: 'public' | 'protected';
  theme: GalleryTheme;
  accent: string;
  font: string;
  grid: GalleryGrid;
  sort: GallerySort;
  welcome: string;
  presetId: string;
  watermarkOn: boolean;
  display: { selection: Size; sharing: Size };
  thumb: Size;
  /** Client proofing (plan p07 T7.8): null = by purpose, until the photographer flips the switch. */
  proofingEnabled: boolean | null;
  /** The *Photos included* box as typed (blank = no number). */
  included: string;
  filenames: boolean;
  notes: boolean;
  retouch: boolean;
  identify: VisitorIdentify;
  /** Downloads (plan p09 D9.11): null = the studio's default for the purpose. */
  downloadMode: DownloadMode | null;
  /** Whether downloads ask for a PIN; the PIN itself is not kept. */
  downloadPinOn: boolean;
};

export type NewGalleryDraft = {
  /** Epoch ms. */
  savedAt: number;
  /** Only the fields that read back valid; the rest keep the form's current values. */
  fields: Partial<DraftFields>;
};

export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

type Check = (value: unknown) => boolean;
const text = (max: number): Check => (v) => typeof v === 'string' && v.length <= max;
const oneOf = (...values: string[]): Check => (v) => typeof v === 'string' && values.includes(v);
const isSize: Check = (v) => {
  const s = v as Partial<Size> | null;
  return typeof s === 'object' && s !== null && Number.isFinite(s.longEdge) && Number.isFinite(s.quality);
};

/** Each field and how it is checked on the way back (the server validates again on Create). */
const FIELDS: Record<keyof DraftFields, Check> = {
  title: text(120),
  shootDate: (v) => v === '' || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)),
  clientName: text(80),
  clientEmail: text(254),
  slugBase: (v) => v === null || (typeof v === 'string' && /^[a-z0-9-]{1,40}$/.test(v)),
  purpose: oneOf('selection', 'sharing'),
  access: oneOf('link', 'password'),
  delivery: oneOf('public', 'protected'),
  theme: oneOf('light', 'dark', 'auto'),
  accent: text(64),
  font: text(64),
  grid: oneOf('masonry', 'justified', 'square'),
  sort: oneOf('filename', 'taken', 'custom'),
  welcome: text(2000),
  presetId: text(64),
  watermarkOn: (v) => typeof v === 'boolean',
  display: (v) => isSize((v as DraftFields['display'] | null)?.selection) && isSize((v as DraftFields['display'] | null)?.sharing),
  thumb: isSize,
  proofingEnabled: (v) => v === null || typeof v === 'boolean',
  included: (v) => typeof v === 'string' && /^\d{0,4}$/.test(v),
  filenames: (v) => typeof v === 'boolean',
  notes: (v) => typeof v === 'boolean',
  retouch: (v) => typeof v === 'boolean',
  identify: oneOf('none', 'name', 'email', 'either'),
  downloadMode: (v) => v === null || (typeof v === 'string' && ['off', 'web', 'full', 'after'].includes(v)),
  downloadPinOn: (v) => typeof v === 'boolean',
};
const KEYS = Object.keys(FIELDS) as (keyof DraftFields)[];

/** The stored text → a draft, or null when it is missing, unreadable, from another version or too old. */
export function parseDraft(raw: string | null, now: number): NewGalleryDraft | null {
  if (!raw) return null;
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return null;
  }
  const { v, savedAt, fields } = (stored ?? {}) as { v?: unknown; savedAt?: unknown; fields?: unknown };
  if (v !== 1 || typeof savedAt !== 'number' || !Number.isFinite(savedAt) || now - savedAt > DRAFT_MAX_AGE_MS || savedAt - now > 60_000) return null;
  if (typeof fields !== 'object' || fields === null) return null;
  const source = fields as Record<string, unknown>;
  const valid: Partial<DraftFields> = {};
  for (const key of KEYS) if (FIELDS[key](source[key])) (valid as Record<string, unknown>)[key] = source[key];
  return Object.keys(valid).length > 0 ? { savedAt, fields: valid } : null;
}

/** The text to store: the known fields only, so nothing else (a password) can ride along. */
export function serializeDraft(fields: DraftFields, now: number): string {
  const picked = Object.fromEntries(KEYS.map((key) => [key, fields[key]]));
  return JSON.stringify({ v: 1, savedAt: now, fields: picked });
}

export function readDraft(storage: DraftStorage | null, now: number): NewGalleryDraft | null {
  try {
    const draft = parseDraft(storage?.getItem(DRAFT_KEY) ?? null, now);
    if (!draft) storage?.removeItem(DRAFT_KEY); // expired or unreadable: no reason to keep it
    return draft;
  } catch {
    return null;
  }
}

export function writeDraft(storage: DraftStorage | null, fields: DraftFields, now: number): void {
  try {
    storage?.setItem(DRAFT_KEY, serializeDraft(fields, now));
  } catch {
    // quota or blocked storage: no draft, no error
  }
}

export function clearDraft(storage: DraftStorage | null): void {
  try {
    storage?.removeItem(DRAFT_KEY);
  } catch {
    // nothing to do
  }
}

/** This browser's localStorage, or null where reading it throws (blocked storage) or on the server. */
export function browserStorage(): DraftStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
