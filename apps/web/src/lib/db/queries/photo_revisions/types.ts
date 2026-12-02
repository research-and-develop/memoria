import { readJson } from '@repo/db/rows';

/** Must match the CHECKs of migration 0010. */
export const REVISION_STATES = ['pending', 'retired'] as const;
export type RevisionState = (typeof REVISION_STATES)[number];
export const REVISION_KINDS = ['replace', 'reprocess'] as const;
export type RevisionKind = (typeof REVISION_KINDS)[number];

/** `declared` is at most this long (ck_photo_revisions_json). */
export const MAX_DECLARED_LENGTH = 2048;

/**
 * An abandoned pending revision is swept after a day (its PUT URLs expired after 10 minutes); a retired
 * one after an hour, so open client pages and the CDN keep the old copies until they reload (D5.27).
 */
export const PENDING_SWEEP_MS = 24 * 60 * 60 * 1000;
export const RETIRED_SWEEP_MS = 60 * 60 * 1000;

/**
 * What to delete when a revision is swept, always built by server code from `keys.ts` (never from
 * input). `derivatives` are deleted from BOTH buckets (a protected gallery keeps them in originals:
 * `deleteDerivatives`); `originals` from the originals bucket.
 */
export type RevisionKeys = { derivatives: string[]; originals: string[] };

/**
 * Mirrors `photo_revisions` (plan p05 M5, D5.27). Pending: the new `rev` a replace or reprocess is
 * uploading, the photo's `base_rev` it replaces and what the browser declared. Retired: the keys a swap
 * made obsolete (or an abandoned pending revision's), waiting for the sweep.
 */
export type PhotoRevisionRow = {
  photo_id: string;
  rev: string;
  gallery_id: string;
  state: RevisionState;
  kind: RevisionKind;
  base_rev: string | null;
  declared: Record<string, unknown> | null;
  keys: RevisionKeys;
  created_at: string;
};

export type PhotoRevisionDbRow = Omit<PhotoRevisionRow, 'declared' | 'keys'> & { declared: string | null; keys: string };

export const PHOTO_REVISION_COLUMNS = 'photo_id, rev, gallery_id, state, kind, base_rev, declared, keys, created_at';

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

export function parseRevisionKeys(json: string): RevisionKeys {
  const value = readJson<Record<string, unknown> | null>(json, null);
  return { derivatives: strings(value?.derivatives), originals: strings(value?.originals) };
}

export function toPhotoRevisionRow(row: PhotoRevisionDbRow): PhotoRevisionRow {
  const declared = readJson<unknown>(row.declared, null);
  return {
    ...row,
    declared: typeof declared === 'object' && declared !== null && !Array.isArray(declared) ? (declared as Record<string, unknown>) : null,
    keys: parseRevisionKeys(row.keys),
  };
}

/** A row the sweep found: what to delete, and the `created_at` its delete repeats (a re-registered pending row is kept). */
export type SweepableRevision = { photo_id: string; rev: string; keys: RevisionKeys; created_at: string };
