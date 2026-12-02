import 'server-only';

import { AppError } from '@repo/core/error';
import { batch, type Options, type Statement } from '@repo/db/client';
import { logger } from '@repo/logger';
import { blobUrls, type SignedUpload } from '@repo/platform/blobUrls';
import { getPlatform } from '@repo/platform/current';
import type { BlobMeta } from '@repo/platform/ports';

import { conditionalAuditStatement } from '@/lib/db/queries/audit_log';
import { bumpContentStatement, photosChangedAt, type GalleryDelivery } from '@/lib/db/queries/galleries';
import {
  deletePendingAfterSwapStatement,
  getPendingRevisions,
  retirePendingStatement,
  retireSwappedStatement,
  upsertPendingStatement,
  type PhotoRevisionRow,
  type RevisionKeys,
  type RevisionKind,
} from '@/lib/db/queries/photo_revisions';
import { findPhotosByHash, getPhotos, listMatchablePhotos, listStalePhotoIds, swapPhotoRevisionStatement, type PhotoRow, type PhotoSwap } from '@/lib/db/queries/photos';
import { readWatermark } from '@/lib/settings/watermark';

import { matchEdits } from './editMatch';
import { adminThumbs } from './adminImages';
import { requireGallery, type GalleryDetail } from './galleries';
import { derivativeBucket, displayKey, newRev, originalKey, photoKeys, thumbKey, type OriginalType } from './keys';
import { MAX_DERIVATIVE_BYTES } from './parseUploadInput';
import type { ProcessingInput, ReplaceInput, ReprocessInput, RevisionInput } from './parseRevisionInput';
import { switchProcessingStatements } from './switchProcessing';
import { deleteDerivatives, mediaPurgeLaterStatement } from './purge';
import { UPLOAD_URL_SECONDS } from './uploads';

/**
 * Replace with an edited version and reprocess (plan p05 M5, D5.27–D5.31). The same two phases as an
 * upload (D5.8): register a PENDING revision per photo (a new `rev`, presigned PUTs; the photo row is not
 * touched), then complete: `head()` the new objects and swap every field at once in one guarded batch,
 * the old keys retired for the sweep an hour later. Nothing streams through the Worker.
 */

// ---------------------------------------------------------------- match (T5.12)

export type MatchPhoto = { photoId: string; filename: string; setId: string; rev: string; thumb: string | null };
export type MatchAnswer = { name: string; photo?: MatchPhoto; candidates?: MatchPhoto[] };

/** Which photo each edited file replaces (`editMatch.ts`): one read of the gallery's ready photos. */
export async function matchGalleryEdits(galleryId: string, names: readonly string[], opts?: Options): Promise<MatchAnswer[]> {
  const gallery = await requireGallery(galleryId, opts);
  const photos = await listMatchablePhotos(galleryId, opts);
  const thumbOf = adminThumbs();
  const thumbs = new Map<string, Promise<string | null>>();
  const view = async (p: (typeof photos)[number]): Promise<MatchPhoto> => {
    let thumb = thumbs.get(p.id);
    if (!thumb) thumbs.set(p.id, (thumb = thumbOf(gallery, { id: p.id, rev: p.rev, ext: p.derivative_ext })));
    return { photoId: p.id, filename: p.filename, setId: p.set_id, rev: p.rev, thumb: await thumb };
  };
  return Promise.all(
    matchEdits(names, photos).map(async (m): Promise<MatchAnswer> => {
      if ('photo' in m) return { name: m.name, photo: await view(m.photo) };
      if ('candidates' in m) return { name: m.name, candidates: await Promise.all(m.candidates.map(view)) };
      return { name: m.name };
    }),
  );
}

// ---------------------------------------------------------------- reprocess (T5.13b)

/** The photos made with another profile than the gallery's (D5.30), and that profile's id. */
export async function staleRevisions(galleryId: string, opts?: Options): Promise<{ profileId: string | null; photoIds: string[] }> {
  const gallery = await requireGallery(galleryId, opts);
  const profileId = gallery.settingsParsed.processing.id ?? null;
  return { profileId, photoIds: await listStalePhotoIds({ galleryId, profileId }, opts) };
}

export type RevisionSource = { photoId: string; baseRev: string; setId: string; filename: string; contentType: OriginalType; url: string };

/** A source URL lives 10 minutes (D5.30): the feeder asks for 10 only when the queue has room. */
export const SOURCE_URL_SECONDS = 600;

/**
 * Presigned GETs of up to 10 originals (D5.30, AGENTS.md → Media rules: the one exception to "downloads
 * only"): this gallery's READY photos only, each with the rev it is at now; others are left out.
 */
export async function revisionSources(galleryId: string, photoIds: readonly string[], opts?: Options): Promise<RevisionSource[]> {
  await requireGallery(galleryId, opts);
  const rows = (await getPhotos({ galleryId, ids: photoIds }, opts)).filter((r) => r.status === 'ready');
  const urls = blobUrls(getPlatform().config());
  const sources = await Promise.all(
    rows.map(async (r) => ({
      photoId: r.id,
      baseRev: r.rev,
      setId: r.set_id,
      filename: r.filename,
      contentType: r.content_type,
      url: await urls.readUrl(photoKeys(r).original, { bucket: 'originals', expiresInSeconds: SOURCE_URL_SECONDS }),
    })),
  );
  const order = (id: string) => photoIds.indexOf(id);
  return sources.sort((a, b) => order(a.photoId) - order(b.photoId));
}

/**
 * The Processing card (open question 19): the gallery's profile with the changed sizes and watermark,
 * switched in one batch (`switchProcessingStatements`: a new profile id, so every photo is stale until
 * reprocessed). `watermark: 'studio'` takes the studio's watermark as it is now (a snapshot, D5.4).
 */
export async function changeProcessing(galleryId: string, input: ProcessingInput, opts?: Options): Promise<{ profileId: string }> {
  const gallery = await requireGallery(galleryId, opts);
  const current = gallery.settingsParsed.processing;
  let watermark = current.watermark;
  if (input.watermark === 'none') watermark = null;
  if (input.watermark === 'studio') {
    const studio = await readWatermark(opts);
    if (studio.kind === 'none') {
      throw new AppError('No watermark', 'WATERMARK_NONE', { status: 400, field: 'watermark', message: 'Set up a watermark in Settings → Watermarks first.' });
    }
    watermark = studio as unknown as Record<string, unknown>;
  }
  const { profileId, statements } = switchProcessingStatements({
    galleryId,
    profile: { display: input.display ?? current.display, thumb: input.thumb ?? current.thumb, watermark, ext: 'webp' },
    now: new Date(),
  });
  const [switched] = await batch(statements, opts);
  if ((switched?.changes ?? 0) === 0) throw new AppError('Gallery gone', 'NOT_FOUND', { status: 404, message: 'This gallery does not exist.' });
  return { profileId };
}

// ---------------------------------------------------------------- register

export type RevisionStatus = 'new' | 'resume' | 'unchanged' | 'duplicate' | 'stale' | 'gone';
export type RevisionUploads = { original?: SignedUpload; thumb: SignedUpload; display: SignedUpload };
export type RegisteredRevision = { photoId: string; status: RevisionStatus; rev?: string; uploads?: RevisionUploads };

/**
 * What a pending revision declares (`photo_revisions.declared`, ≤ 2048): server-shaped from the parsed
 * input plus the profile id the gallery had at registration (D5.30), never the raw body.
 */
export type Declared = {
  profileId: string | null;
  ext: 'webp' | 'jpg';
  thumb: number;
  display: number;
  displayWidth: number;
  displayHeight: number;
  color: string;
  original?: { contentType: OriginalType; bytes: number; width: number; height: number; sha256: string; meta: Record<string, unknown> };
};

function declaredOf(input: ReplaceInput | ReprocessInput, profileId: string | null): Declared {
  if ('edit' in input) {
    const e = input.edit;
    return {
      profileId,
      ext: e.derivativeExt,
      thumb: e.bytes.thumb,
      display: e.bytes.display,
      displayWidth: e.displayWidth,
      displayHeight: e.displayHeight,
      color: e.color,
      original: { contentType: e.contentType, bytes: e.bytes.original, width: e.width, height: e.height, sha256: e.sha256, meta: e.meta },
    };
  }
  const d = input.derivatives;
  return { profileId, ext: d.derivativeExt, thumb: d.thumb, display: d.display, displayWidth: d.displayWidth, displayHeight: d.displayHeight, color: d.color };
}

/** The keys a revision writes: its derivatives, and for a replace its original under `originalRev = rev` (D5.28). */
function revisionKeys(galleryId: string, photoId: string, rev: string, d: Declared): RevisionKeys {
  return {
    derivatives: [thumbKey(galleryId, photoId, rev, d.ext), displayKey(galleryId, photoId, rev, d.ext)],
    originals: d.original ? [originalKey(galleryId, photoId, d.original.contentType, rev)] : [],
  };
}

const sameKeys = (a: RevisionKeys, b: RevisionKeys) => JSON.stringify(a) === JSON.stringify(b);
const derivativeType = (ext: 'webp' | 'jpg') => (ext === 'webp' ? 'image/webp' : 'image/jpeg');

async function signedUploads(galleryId: string, photoId: string, rev: string, d: Declared, delivery: GalleryDelivery): Promise<RevisionUploads> {
  const urls = blobUrls(getPlatform().config());
  const opts = { expiresInSeconds: UPLOAD_URL_SECONDS };
  const bucket = derivativeBucket(delivery);
  const type = derivativeType(d.ext);
  const [thumb, display, original] = await Promise.all([
    urls.uploadUrl(thumbKey(galleryId, photoId, rev, d.ext), { contentType: type, size: d.thumb, bucket, ...opts }),
    urls.uploadUrl(displayKey(galleryId, photoId, rev, d.ext), { contentType: type, size: d.display, bucket, ...opts }),
    d.original
      ? urls.uploadUrl(originalKey(galleryId, photoId, d.original.contentType, rev), { contentType: d.original.contentType, size: d.original.bytes, bucket: 'originals', ...opts })
      : Promise.resolve(undefined),
  ]);
  return { ...(original ? { original } : {}), thumb, display };
}

/**
 * Register up to 10 revisions of one kind. Per photo: `gone` (not ready), `stale` (no longer at
 * `baseRev`), for a replace `unchanged` (the photo already has this file) or `duplicate` (another photo
 * has it); else `new` or `resume` (the same pending revision again: same rev, same keys, new URLs). A
 * different pending revision is retired first (its objects go to the sweep). One read round, one batch.
 */
export async function registerRevisions(galleryId: string, input: RevisionInput, opts?: Options): Promise<RegisteredRevision[]> {
  const gallery = await requireGallery(galleryId, opts);
  const kind: RevisionKind = input.kind;
  const items: (ReplaceInput | ReprocessInput)[] = input.photos;
  const ids = items.map((p) => p.photoId);
  const hashes = input.kind === 'replace' ? input.photos.map((p) => p.edit.sha256) : [];
  const [rows, pendings, holders] = await Promise.all([
    getPhotos({ galleryId, ids }, opts),
    getPendingRevisions({ galleryId, photoIds: ids }, opts),
    findPhotosByHash({ galleryId, hashes }, opts),
  ]);
  const profileId = gallery.settingsParsed.processing.id ?? null;
  const now = new Date().toISOString();
  const answers = new Map<string, RegisteredRevision>();
  const retires: Statement[] = [];
  const upserts: { photoId: string; rev: string; declared: Declared; statement: Statement }[] = [];

  for (const item of items) {
    const { photoId, baseRev } = item;
    const row = rows.find((r) => r.id === photoId);
    if (!row || row.status !== 'ready') {
      answers.set(photoId, { photoId, status: 'gone' });
      continue;
    }
    if (row.rev !== baseRev) {
      answers.set(photoId, { photoId, status: 'stale' });
      continue;
    }
    const declared = declaredOf(item, profileId);
    if (declared.original) {
      const holder = holders.find((h) => h.sha256 === declared.original!.sha256);
      if (holder) {
        answers.set(photoId, { photoId, status: holder.id === photoId ? 'unchanged' : 'duplicate' });
        continue;
      }
    }
    const existing = pendings.find((p) => p.photo_id === photoId);
    const reuse =
      existing && existing.kind === kind && existing.base_rev === baseRev && sameKeys(existing.keys, revisionKeys(galleryId, photoId, existing.rev, declared));
    if (existing && !reuse) retires.push(retirePendingStatement({ photoId, rev: existing.rev, now }));
    const rev = reuse ? existing.rev : newRev();
    answers.set(photoId, { photoId, status: reuse ? 'resume' : 'new', rev });
    upserts.push({
      photoId,
      rev,
      declared,
      statement: upsertPendingStatement({ photoId, galleryId, rev, kind, baseRev, declared, keys: revisionKeys(galleryId, photoId, rev, declared), now }),
    });
  }

  if (upserts.length > 0) {
    const results = await batch<{ rev: string }>([...retires, ...upserts.map((u) => u.statement)], opts);
    const upserted = results.slice(retires.length);
    upserts.forEach((u, i) => {
      // Nothing returned: the photo changed between the read and the batch.
      if ((upserted[i]?.rows.length ?? 0) === 0) answers.set(u.photoId, { photoId: u.photoId, status: 'stale' });
    });
  }

  return Promise.all(
    items.map(async ({ photoId }) => {
      const answer = answers.get(photoId)!;
      const u = upserts.find((x) => x.photoId === photoId);
      if ((answer.status !== 'new' && answer.status !== 'resume') || !u) return answer;
      return { ...answer, uploads: await signedUploads(galleryId, photoId, u.rev, u.declared, gallery.delivery) };
    }),
  );
}

// ---------------------------------------------------------------- complete

export type RevisionFailure = { id: string; reason: 'UPLOAD_MISSING' | 'UPLOAD_MISMATCH' | 'STALE' | 'DUPLICATE' | 'NOT_FOUND' };
export type RevisionCompleteResult = { done: string[]; failed: RevisionFailure[] };

function readDeclared(revision: PhotoRevisionRow): Declared | null {
  const d = revision.declared as Partial<Declared> | null;
  if (!d || (d.ext !== 'webp' && d.ext !== 'jpg') || typeof d.thumb !== 'number' || typeof d.display !== 'number') return null;
  return d as Declared;
}

/** The new objects of one revision as stored, against what was declared. */
async function checkRevisionObjects(galleryId: string, photoId: string, rev: string, d: Declared, delivery: GalleryDelivery): Promise<'ok' | 'UPLOAD_MISSING' | 'UPLOAD_MISMATCH'> {
  const platform = getPlatform();
  const derivatives = platform.blobs(derivativeBucket(delivery));
  const [thumb, display, original] = await Promise.all([
    derivatives.head(thumbKey(galleryId, photoId, rev, d.ext)),
    derivatives.head(displayKey(galleryId, photoId, rev, d.ext)),
    d.original ? platform.blobs('originals').head(originalKey(galleryId, photoId, d.original.contentType, rev)) : Promise.resolve(null),
  ]);
  if (!thumb || !display || (d.original && !original)) return 'UPLOAD_MISSING';
  const typed = (meta: BlobMeta, want: string) => (meta.contentType ?? '').split(';')[0]!.trim().toLowerCase() === want;
  const type = derivativeType(d.ext);
  const derivativesOk =
    thumb.size === d.thumb && display.size === d.display && thumb.size <= MAX_DERIVATIVE_BYTES && display.size <= MAX_DERIVATIVE_BYTES && typed(thumb, type) && typed(display, type);
  const originalOk = !d.original || (original !== null && original.size === d.original.bytes && typed(original, d.original.contentType));
  return derivativesOk && originalOk ? 'ok' : 'UPLOAD_MISMATCH';
}

/** The photo's `processing` after the swap: the gallery's profile, labelled with the id it was made with. */
function processingOf(gallery: GalleryDetail, d: Declared): Record<string, unknown> {
  const current = gallery.settingsParsed.processing;
  if ((current.id ?? null) === d.profileId) return current as unknown as Record<string, unknown>;
  const { id: _old, ...rest } = current;
  return d.profileId ? { id: d.profileId, ...rest } : rest;
}

function swapOf(gallery: GalleryDetail, row: PhotoRow, revision: PhotoRevisionRow, d: Declared, batchNow: string): PhotoSwap {
  return {
    photoId: row.id,
    galleryId: gallery.id,
    baseRev: row.rev,
    rev: revision.rev,
    derivativeExt: d.ext,
    displayWidth: d.displayWidth,
    displayHeight: d.displayHeight,
    color: d.color,
    processing: processingOf(gallery, d),
    bytes: (d.original ? d.original.bytes : row.original_bytes) + d.thumb + d.display,
    ...(d.original
      ? {
          original: {
            originalRev: revision.rev,
            contentType: d.original.contentType,
            originalBytes: d.original.bytes,
            width: d.original.width,
            height: d.original.height,
            sha256: d.original.sha256,
            meta: d.original.meta,
          },
        }
      : {}),
    batchNow,
  };
}

/** The keys the swap makes obsolete, from the row as read (its rev is the revision's base, D5.27). */
function oldKeys(row: PhotoRow, kind: RevisionKind): RevisionKeys {
  const keys = photoKeys(row);
  return { derivatives: [keys.thumb, keys.display], originals: kind === 'replace' ? [keys.original] : [] };
}

/**
 * Complete up to 8 revisions: `head()` each one's new objects, then ONE batch swaps the good ones (per
 * photo: the guarded swap, the retire of the old keys, the pending row out, each chained on the one
 * before), bumps the content version, audits, and schedules the sweep an hour on. A swap that lost is
 * `STALE` (or `DUPLICATE`: another photo took the hash), and its pending objects go to the sweep. A
 * repeat after success answers done. A mismatched upload's new objects are deleted; the browser re-PUTs.
 */
export async function completeRevisions(galleryId: string, photos: readonly { photoId: string; rev: string }[], opts?: Options): Promise<RevisionCompleteResult> {
  const gallery = await requireGallery(galleryId, opts);
  const ids = photos.map((p) => p.photoId);
  const [rows, pendings] = await Promise.all([getPhotos({ galleryId, ids }, opts), getPendingRevisions({ galleryId, photoIds: ids }, opts)]);
  const result: RevisionCompleteResult = { done: [], failed: [] };
  const now = new Date().toISOString();
  const giveUp: Statement[] = [];
  const toCheck: { row: PhotoRow; revision: PhotoRevisionRow; declared: Declared }[] = [];

  for (const { photoId, rev } of photos) {
    const row = rows.find((r) => r.id === photoId);
    const revision = pendings.find((p) => p.photo_id === photoId && p.rev === rev);
    const declared = revision ? readDeclared(revision) : null;
    if (!revision || !declared) {
      if (row?.status === 'ready' && row.rev === rev) result.done.push(photoId);
      else result.failed.push({ id: photoId, reason: 'NOT_FOUND' });
      continue;
    }
    if (!row || row.status !== 'ready' || row.rev !== revision.base_rev) {
      result.failed.push({ id: photoId, reason: !row || row.status !== 'ready' ? 'NOT_FOUND' : 'STALE' });
      giveUp.push(retirePendingStatement({ photoId, rev, now }));
      continue;
    }
    toCheck.push({ row, revision, declared });
  }

  const checks = await Promise.all(
    toCheck.map(async (c) => ({ ...c, check: await checkRevisionObjects(galleryId, c.row.id, c.revision.rev, c.declared, gallery.delivery) })),
  );
  const swaps: typeof checks = [];
  for (const c of checks) {
    if (c.check === 'ok') {
      swaps.push(c);
      continue;
    }
    result.failed.push({ id: c.row.id, reason: c.check });
    if (c.check === 'UPLOAD_MISMATCH') {
      await Promise.all([getPlatform().blobs('originals').delete(c.revision.keys.originals), deleteDerivatives(c.revision.keys.derivatives)]);
      logger.warn({ event: 'revision_mismatch', galleryId, photoId: c.row.id });
    }
  }

  if (swaps.length > 0) {
    const batchNow = new Date().toISOString();
    const kind = swaps[0]!.revision.kind;
    const changed = photosChangedAt(galleryId, batchNow);
    const statements: Statement[] = [];
    for (const s of swaps) {
      statements.push(
        swapPhotoRevisionStatement(swapOf(gallery, s.row, s.revision, s.declared, batchNow)),
        retireSwappedStatement({ photoId: s.row.id, galleryId, baseRev: s.row.rev, kind: s.revision.kind, keys: oldKeys(s.row, s.revision.kind), now: batchNow }),
        deletePendingAfterSwapStatement({ photoId: s.row.id, rev: s.revision.rev }),
      );
    }
    const results = await batch(
      [
        ...statements,
        bumpContentStatement({ id: galleryId, now: batchNow, when: changed }),
        conditionalAuditStatement(
          {
            action: 'update',
            entity: 'galleries',
            entityId: galleryId,
            summary: kind === 'replace' ? 'Replaced photos with edited versions' : 'Reprocessed photos',
            details: { event: kind, count: swaps.length },
          },
          changed.sql,
          changed.params,
        ),
        mediaPurgeLaterStatement(new Date(batchNow)),
      ],
      opts,
    );
    const lost = swaps.filter((_, i) => (results[i * 3]?.changes ?? 0) === 0);
    for (const s of swaps) if (!lost.includes(s)) result.done.push(s.row.id);
    if (lost.length > 0) {
      // Another revision won (the rev moved: STALE), or another photo took this file's hash (DUPLICATE).
      const now2 = await getPhotos({ galleryId, ids: lost.map((s) => s.row.id) }, opts);
      for (const s of lost) {
        const current = now2.find((r) => r.id === s.row.id);
        const moved = !current || current.status !== 'ready' || current.rev !== s.row.rev;
        result.failed.push({ id: s.row.id, reason: moved || !s.declared.original ? 'STALE' : 'DUPLICATE' });
        giveUp.push(retirePendingStatement({ photoId: s.row.id, rev: s.revision.rev, now: batchNow }));
      }
    }
  }
  if (giveUp.length > 0) await batch(giveUp, opts);

  const order = (id: string) => ids.indexOf(id);
  result.done.sort((a, b) => order(a) - order(b));
  result.failed.sort((a, b) => order(a.id) - order(b.id));
  return result;
}
