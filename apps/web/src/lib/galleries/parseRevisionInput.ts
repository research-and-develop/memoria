import { isUuid } from '@repo/core/validation';

import { cleanText } from './parseGalleryInput';
import { fail, originalFields, parseDerivatives, record, type DerivativeInput, type Parsed, type UploadPhotoInput } from './parseUploadInput';

/**
 * The requests of a replace or reprocess (plan p05 M5, D5.27–D5.30, the Routes table). Pure. As with an
 * upload, everything is what the browser CLAIMS: the complete request checks the stored objects with
 * `head()` against these numbers.
 */

/** Names per match request (one drop of edits). */
export const MATCH_BATCH = 500;
/** Photos per revisions request: as register (≤ 30 signatures, D5.8). */
export const REVISION_BATCH = 10;
/** Photos per complete request: ≤ 3 `head()`s each + a few D1 calls stay inside 50 subrequests. */
export const REVISION_COMPLETE_BATCH = 8;
/** An edit's camera details, kept in `photo_revisions.declared` until the swap (≤ 2048 in all). */
export const REVISION_META_MAX = 1024;

const REV_RE = /^[a-z2-9]{8}$/;

export type ReplaceInput = { photoId: string; baseRev: string; edit: Omit<UploadPhotoInput, 'filename' | 'takenAt'> };
export type ReprocessInput = { photoId: string; baseRev: string; derivatives: DerivativeInput };
export type RevisionInput = { kind: 'replace'; photos: ReplaceInput[] } | { kind: 'reprocess'; photos: ReprocessInput[] };

export function parseMatchInput(body: unknown): Parsed<{ names: string[] }> {
  const names = record(body)?.names;
  if (!Array.isArray(names) || names.length === 0 || names.length > MATCH_BATCH) return fail('names', `Match 1–${MATCH_BATCH} files at a time.`);
  const cleaned: string[] = [];
  for (const raw of names) {
    const name = typeof raw === 'string' ? cleanText(raw) : '';
    if (!name || [...name].length > 255) return fail('names', 'A filename is 1–255 characters.');
    cleaned.push(name);
  }
  return { ok: true, value: { names: cleaned } };
}

function target(p: Record<string, unknown>, at: (field: string) => string): Parsed<{ photoId: string; baseRev: string }> {
  if (typeof p.photoId !== 'string' || !isUuid(p.photoId)) return fail(at('photoId'), 'Choose a photo of this gallery.');
  if (typeof p.baseRev !== 'string' || !REV_RE.test(p.baseRev)) return fail(at('baseRev'), 'Invalid photo version.');
  return { ok: true, value: { photoId: p.photoId, baseRev: p.baseRev } };
}

export function parseRevisionInput(body: unknown): Parsed<RevisionInput> {
  const input = record(body) ?? {};
  const kind = input.kind;
  if (kind !== 'replace' && kind !== 'reprocess') return fail('kind', 'Replace or reprocess.');
  if (!Array.isArray(input.photos) || input.photos.length === 0 || input.photos.length > REVISION_BATCH) {
    return fail('photos', `Send 1–${REVISION_BATCH} photos at a time.`);
  }
  const replace: ReplaceInput[] = [];
  const reprocess: ReprocessInput[] = [];
  for (const [i, raw] of input.photos.entries()) {
    const at = (field: string) => `photos.${i}.${field}`;
    const p = record(raw);
    if (!p) return fail(at('photo'), 'Each photo must be an object.');
    const t = target(p, at);
    if (!t.ok) return t;
    if (kind === 'replace') {
      const edit = originalFields(p, at, REVISION_META_MAX, null);
      if (!edit.ok) return edit;
      const { filename: _f, takenAt: _t, ...rest } = edit.value;
      replace.push({ ...t.value, edit: rest });
    } else {
      const derivatives = parseDerivatives(p, at);
      if (!derivatives.ok) return derivatives;
      reprocess.push({ ...t.value, derivatives: derivatives.value });
    }
  }
  const ids = kind === 'replace' ? replace.map((p) => p.photoId) : reprocess.map((p) => p.photoId);
  if (new Set(ids).size !== ids.length) return fail('photos', 'The same photo appears twice in one request.');
  if (kind === 'replace' && new Set(replace.map((p) => p.edit.sha256)).size !== replace.length) return fail('photos', 'The same file appears twice in one request.');
  return { ok: true, value: kind === 'replace' ? { kind, photos: replace } : { kind, photos: reprocess } };
}

export function parseRevisionCompleteInput(body: unknown): Parsed<{ photos: { photoId: string; rev: string }[] }> {
  const photos = record(body)?.photos;
  if (!Array.isArray(photos) || photos.length === 0 || photos.length > REVISION_COMPLETE_BATCH) {
    return fail('photos', `Complete 1–${REVISION_COMPLETE_BATCH} photos at a time.`);
  }
  const out: { photoId: string; rev: string }[] = [];
  for (const raw of photos) {
    const p = record(raw);
    if (!p || typeof p.photoId !== 'string' || !isUuid(p.photoId) || typeof p.rev !== 'string' || !REV_RE.test(p.rev)) {
      return fail('photos', 'Invalid photo.');
    }
    if (!out.some((o) => o.photoId === p.photoId)) out.push({ photoId: p.photoId, rev: p.rev });
  }
  return { ok: true, value: { photos: out } };
}

/** The routes' limits (here, not in the route files: a Next route exports only its handlers). Per hour. */
export const MATCH_RATE_RULE = { bucket: 'revision_match', limit: 120, windowSeconds: 3600 } as const;
/** As register (D5.8): 6,000 photos an hour, far above a real replace or reprocess, a ceiling for a stolen session. */
export const REVISION_RATE_RULE = { bucket: 'revision_register', limit: 600, windowSeconds: 3600 } as const;
