import 'server-only';

import { AppError } from '@repo/core/error';
import { batch, type Options, type Statement } from '@repo/db/client';
import { logger } from '@repo/logger';
import { getPlatform } from '@repo/platform/current';

import { auditStatement, conditionalAuditStatement } from '@/lib/db/queries/audit_log';
import {
  bumpContentStatement,
  CHANGED,
  changeAccessStatement,
  changeDeliveryStatement,
  getGallery,
  insertGalleryStatement,
  listGalleries,
  publishStatement,
  restoreGalleryStatement,
  setDownloadPinStatement,
  softDeleteGalleryStatement,
  unpublishStatement,
  updateGalleryStatement,
  type GalleryCursor,
  type GalleryRow,
} from '@/lib/db/queries/galleries';
import { countSubmittedSelections } from '@/lib/db/queries/favorite_lists';
import { cancelPendingJobsStatement } from '@/lib/db/queries/jobs';
import { insertSetStatement, listSets, type PhotoSetRow } from '@/lib/db/queries/photo_sets';
import { countUnfinishedUploads, getCoverPhotos, resortStatement } from '@/lib/db/queries/photos';
import { sealDownloadPin } from '@/lib/downloads/pin';
import { readWatermark, watermarkImageUrl } from '@/lib/settings/watermark';
import { settingsCipher } from '@/lib/settings/secrets';

import { adminThumbs } from './adminImages';
import { parseGallerySettings, type GallerySettings } from './gallerySettings';
import { newRev } from './keys';
import type { GalleryCreateInput, GalleryPatchInput } from './parseGalleryInput';
import { sealGalleryPassword } from './password';
import { GALLERY_PURGE_AFTER_MS, galleryPurgeJobStatement, galleryPurgeRef } from './purge';
import { joinSlug, slugBase, slugSuffix, suffixOf } from './slug';

/**
 * Galleries (plan p05 T5.3): create, read, list, edit, publish, new link. Each write is ONE batch
 * whose statements carry their own guards (no read-check-write), with its audit row; the content
 * version moves only on a real change (D5.12). Never logs or audits a password or an address.
 */

export const DEFAULT_SET_NAME = 'Photos';

export type GalleryDetail = GalleryRow & { settingsParsed: GallerySettings; sets: PhotoSetRow[] };

function notFound(): AppError {
  return new AppError('Gallery not found', 'NOT_FOUND', { status: 404, message: 'This gallery does not exist.' });
}

function slugTaken(): AppError {
  return new AppError('Slug taken', 'SLUG_TAKEN', { status: 409, field: 'slug', message: 'Another gallery already uses this address. Try another one.' });
}

const isSlugClash = (error: unknown) => error instanceof Error && /UNIQUE constraint failed: galleries\.slug/.test(error.message);

/** The settings, their defaults filled in; what was invalid is logged (by id, never a value). */
export function gallerySettingsOf(row: GalleryRow): GallerySettings {
  const { value, invalid } = parseGallerySettings(row.settings);
  if (invalid.length > 0) logger.warn({ event: 'gallery_settings_invalid', galleryId: row.id, fields: invalid });
  return value;
}

async function cipher() {
  const key = getPlatform().config().settingsKey;
  if (!key) {
    throw new AppError('No settings key', 'SETTINGS_KEY_MISSING', {
      status: 503,
      message: 'The server has no SETTINGS_ENCRYPTION_KEY yet: the person who installed Memoria must set it.',
    });
  }
  return settingsCipher(key);
}

/** A live gallery (404 for a missing or deleted one), with its parsed settings and sets. */
export async function requireGallery(id: string, opts?: Options): Promise<GalleryDetail> {
  const row = await getGallery(id, opts);
  if (!row || row.deleted_at) throw notFound();
  return { ...row, settingsParsed: gallerySettingsOf(row), sets: await listSets(id, opts) };
}

/**
 * Create (D5.3, D5.4): the gallery with its processing snapshot (sizes and the studio watermark as it
 * is now), one set, the audit row, in one batch. A slug clash retries once with a new random part.
 */
export async function createGallery(input: GalleryCreateInput, opts?: Options): Promise<{ id: string; slug: string }> {
  let watermark: Record<string, unknown> | null = null;
  if (input.watermark) {
    const current = await readWatermark(opts);
    if (current.kind === 'none') {
      throw new AppError('No watermark', 'WATERMARK_NONE', { status: 400, field: 'watermark', message: 'Set up a watermark in Settings → Watermarks first.' });
    }
    watermark = current as unknown as Record<string, unknown>;
  }
  const id = crypto.randomUUID();
  const passwordSealed = input.access === 'password' && input.password ? await sealGalleryPassword(await cipher(), id, input.password) : null;
  const settings: GallerySettings = {
    processing: { id: newRev(), display: input.display, thumb: input.thumb, watermark, ext: 'webp' },
    theme: input.theme,
    accent: input.accent,
    font: input.font,
    grid: input.grid,
    sort: input.sort,
    welcome: input.welcome,
    proofing: input.proofing,
    identify: input.identify,
    downloads: input.downloads,
  };
  // The download PIN (plan p09 D9.6), sealed under the gallery's id and set in the create batch.
  const pinSealed = input.downloadPin ? await sealDownloadPin(await cipher(), id, input.downloadPin) : null;
  const base = input.slugBase ?? slugBase(input.title);
  const now = new Date().toISOString();

  for (let attempt = 0; ; attempt += 1) {
    const slug = joinSlug(base, slugSuffix());
    try {
      await batch(
        [
          insertGalleryStatement({
            id,
            slug,
            title: input.title,
            shootDate: input.shootDate,
            clientName: input.clientName,
            clientEmail: input.clientEmail,
            purpose: input.purpose,
            access: input.access,
            passwordSealed,
            delivery: input.delivery,
            settings,
            now,
          }),
          insertSetStatement({ id: crypto.randomUUID(), galleryId: id, name: DEFAULT_SET_NAME, now }),
          ...(pinSealed ? [setDownloadPinStatement({ id, sealed: pinSealed, now })] : []),
          auditStatement({
            action: 'create',
            entity: 'galleries',
            entityId: id,
            summary: 'Created a gallery',
            details: { purpose: input.purpose, access: input.access, delivery: input.delivery, watermark: watermark !== null, downloadPin: pinSealed !== null },
          }),
        ],
        opts,
      );
      return { id, slug };
    } catch (error) {
      if (isSlugClash(error) && attempt === 0) continue;
      if (isSlugClash(error)) throw slugTaken();
      throw error;
    }
  }
}

/**
 * Image delivery (plan p06 D6.22), sent on its own: one guarded write, then the cache bump and the audit
 * only if it changed. Refused (409 `DELIVERY_LOCKED`) once the gallery holds photos: they are stored in the
 * other bucket (D6.21).
 */
async function changeDelivery(current: GalleryDetail, delivery: GalleryPatchInput['delivery'] & string, opts?: Options): Promise<void> {
  if (current.delivery === delivery) return;
  const now = new Date().toISOString();
  const [result] = await batch(
    [
      changeDeliveryStatement({ id: current.id, delivery, now }),
      bumpContentStatement({ id: current.id, now, when: CHANGED }),
      conditionalAuditStatement({ action: 'update', entity: 'galleries', entityId: current.id, summary: 'Changed the image delivery', details: { delivery } }, CHANGED.sql, []),
    ],
    opts,
  );
  if ((result?.changes ?? 0) === 0) {
    throw new AppError('Delivery locked', 'DELIVERY_LOCKED', {
      status: 409,
      field: 'delivery',
      message: 'The image delivery can change only while the gallery has no photos: its photos are stored for the current choice.',
    });
  }
}

/**
 * Edit (D5.10): only the fields sent, settings merged with `json_patch`; a link gallery's slug keeps
 * its random part (D5.3); a sort change re-sorts its photos in the same batch, after the settings
 * write (D5.23); an access change bumps the password version. Bumps the content version and audits
 * (field names only).
 */
export async function patchGallery(id: string, patch: GalleryPatchInput, opts?: Options): Promise<void> {
  const current = await requireGallery(id, opts);
  if (patch.delivery !== undefined) return changeDelivery(current, patch.delivery, opts);
  const access = patch.access ?? current.access;

  let slug: string | undefined;
  if (patch.slug !== undefined) {
    if (access !== 'password') {
      throw new AppError('Link slug', 'SLUG_SUFFIX_REQUIRED', { status: 400, field: 'slug', message: 'A link gallery keeps the random part of its address: change only the readable part.' });
    }
    slug = patch.slug;
  } else if (patch.slugBase !== undefined || (patch.access === 'link' && !suffixOf(current.slug))) {
    // Link galleries: the readable part changes, the random part stays (a fresh one if it had none).
    const suffix = suffixOf(current.slug) ?? slugSuffix();
    slug = joinSlug(patch.slugBase ?? current.slug.replace(/-[a-z2-9]{10}$/, ''), suffix);
  }

  const settingsPatch: Record<string, unknown> = {};
  for (const key of ['theme', 'accent', 'font', 'grid', 'sort', 'welcome'] as const) {
    if (patch[key] !== undefined) settingsPatch[key] = patch[key];
  }
  // Proofing (plan p07 T7.8): merged field by field; the content version bump below makes the cached
  // photo JSON pick up `filenames`.
  if (patch.proofing !== undefined) settingsPatch.proofing = patch.proofing;
  if (patch.identify !== undefined) settingsPatch.identify = patch.identify;
  // Downloads (plan p09 D9.11): `{ mode: null }` is merged as "by purpose".
  if (patch.downloads !== undefined) settingsPatch.downloads = patch.downloads;
  const now = new Date().toISOString();
  const statements: Statement[] = [
    updateGalleryStatement({
      id,
      now,
      patch: {
        title: patch.title,
        shootDate: patch.shootDate,
        clientName: patch.clientName,
        clientEmail: patch.clientEmail,
        slug,
        settingsPatch: Object.keys(settingsPatch).length > 0 ? settingsPatch : undefined,
      },
    }),
  ];
  if (patch.sort !== undefined && patch.sort !== current.settingsParsed.sort) statements.push(resortStatement(id));
  if (patch.access !== undefined || patch.password !== undefined) {
    const sealed = access === 'password' && patch.password ? await sealGalleryPassword(await cipher(), id, patch.password) : null;
    if (access === 'password' && !sealed) {
      throw new AppError('Password required', 'INVALID_PARAMS', { status: 400, field: 'password', message: 'Enter a password for the gallery.' });
    }
    statements.push(changeAccessStatement({ id, access, passwordSealed: sealed, now }));
  }
  const fields = Object.keys(patch).filter((k) => k !== 'password');
  statements.push(bumpContentStatement({ id, now }));
  statements.push(auditStatement({ action: 'update', entity: 'galleries', entityId: id, summary: 'Edited a gallery', details: { fields } }));
  try {
    await batch(statements, opts);
  } catch (error) {
    if (isSlugClash(error)) throw slugTaken();
    throw error;
  }
}

/**
 * Publish or unpublish (D5.19). A chain of guards: the bump only when the status changed, the audit
 * only when the bump happened, so a repeat writes nothing at all.
 */
export async function setPublished(id: string, published: boolean, opts?: Options): Promise<void> {
  await requireGallery(id, opts);
  const now = new Date().toISOString();
  await batch(
    [
      published ? publishStatement({ id, now }) : unpublishStatement({ id, now }),
      bumpContentStatement({ id, now, when: CHANGED }),
      conditionalAuditStatement(
        { action: 'update', entity: 'galleries', entityId: id, summary: published ? 'Published a gallery' : 'Unpublished a gallery', details: { event: published ? 'publish' : 'unpublish' } },
        CHANGED.sql,
        [],
      ),
    ],
    opts,
  );
}

/**
 * Delete (D5.17): soft — `deleted_at = now` (gone from lists and clients at once) and, in the same
 * batch, `gallery.purge` for now + 7 days, written only if this delete happened and none is alive.
 * Returns when the purge will run.
 */
export async function softDeleteGallery(id: string, opts?: Options): Promise<{ purgeAt: string }> {
  await requireGallery(id, opts);
  const now = new Date();
  const iso = now.toISOString();
  const purgeAt = new Date(now.getTime() + GALLERY_PURGE_AFTER_MS);
  const deletedNow: { sql: string; params: string[] } = { sql: 'EXISTS (SELECT 1 FROM galleries WHERE id = ? AND deleted_at = ?)', params: [id, iso] };
  await batch(
    [
      softDeleteGalleryStatement({ id, now: iso }),
      galleryPurgeJobStatement({ galleryId: id, run: 0, now, runAfter: purgeAt, extra: deletedNow }),
      conditionalAuditStatement(
        { action: 'delete', entity: 'galleries', entityId: id, summary: 'Deleted a gallery', details: { event: 'soft_delete', purgeAt: purgeAt.toISOString() } },
        deletedNow.sql,
        deletedNow.params,
      ),
    ],
    opts,
  );
  return { purgeAt: purgeAt.toISOString() };
}

/**
 * Restore (D5.17): only inside the 7-day window; the pending purge is cancelled in the same batch,
 * only if the restore happened. 404 for a missing or live gallery, 409 once the window has passed.
 */
export async function restoreGallery(id: string, opts?: Options): Promise<void> {
  const row = await getGallery(id, opts);
  if (!row || !row.deleted_at) throw notFound();
  const now = new Date();
  const iso = now.toISOString();
  const restored = { sql: 'EXISTS (SELECT 1 FROM galleries WHERE id = ? AND deleted_at IS NULL)', params: [id] };
  const [result] = await batch(
    [
      restoreGalleryStatement({ id, now: iso, windowStart: new Date(now.getTime() - GALLERY_PURGE_AFTER_MS).toISOString() }),
      cancelPendingJobsStatement({ ref: galleryPurgeRef(id), kind: 'gallery.purge', now: iso, when: restored }),
      conditionalAuditStatement({ action: 'update', entity: 'galleries', entityId: id, summary: 'Restored a gallery', details: { event: 'restore' } }, restored.sql, restored.params),
    ],
    opts,
  );
  if ((result?.changes ?? 0) === 0) {
    throw new AppError('Restore window passed', 'RESTORE_WINDOW_PASSED', { status: 409, message: 'This gallery is being removed for good and can no longer be restored.' });
  }
}

/** New link (D5.3): a new random part; the old address stops at once. Retries once on a clash. */
export async function newLink(id: string, opts?: Options): Promise<string> {
  const current = await requireGallery(id, opts);
  const base = current.slug.replace(/-[a-z2-9]{10}$/, '');
  for (let attempt = 0; ; attempt += 1) {
    const slug = joinSlug(base, slugSuffix());
    const now = new Date().toISOString();
    try {
      await batch(
        [
          updateGalleryStatement({ id, now, patch: { slug } }),
          bumpContentStatement({ id, now, when: CHANGED }),
          auditStatement({ action: 'update', entity: 'galleries', entityId: id, summary: 'New gallery link', details: { event: 'new-link' } }),
        ],
        opts,
      );
      return slug;
    } catch (error) {
      if (isSlugClash(error) && attempt === 0) continue;
      if (isSlugClash(error)) throw slugTaken();
      throw error;
    }
  }
}

/** A card of the galleries list. */
export type GalleryCard = {
  id: string;
  slug: string;
  title: string;
  status: GalleryRow['status'];
  purpose: GalleryRow['purpose'];
  photoCount: number;
  shootDate: string | null;
  createdAt: string;
  deletedAt: string | null;
  /** When a deleted gallery is removed for good (deleted + 7 days); null for a live one. */
  purgeAt: string | null;
  /** The cover's thumbnail URL (public domain or the dev read route), or null. */
  coverUrl: string | null;
};

export async function listGalleryCards(input: { deleted?: boolean; cursor?: GalleryCursor | null }, opts?: Options): Promise<{ cards: GalleryCard[]; next: GalleryCursor | null }> {
  const rows = await listGalleries({ deleted: input.deleted, cursor: input.cursor }, opts);
  const covers = await getCoverPhotos(rows.map((r) => r.cover_photo_id).filter((v): v is string => v !== null), opts);
  const thumbs = adminThumbs();
  const coverUrl = async (row: GalleryRow): Promise<string | null> => {
    const cover = covers.find((c) => c.id === row.cover_photo_id && c.gallery_id === row.id);
    return cover ? thumbs(row, { id: cover.id, rev: cover.rev, ext: cover.derivative_ext }) : null;
  };
  const cards = await Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      status: row.status,
      purpose: row.purpose,
      photoCount: row.photo_count,
      shootDate: row.shoot_date,
      createdAt: row.created_at,
      deletedAt: row.deleted_at,
      purgeAt: row.deleted_at ? new Date(Date.parse(row.deleted_at) + GALLERY_PURGE_AFTER_MS).toISOString() : null,
      coverUrl: await coverUrl(row),
    })),
  );
  const last = rows.length === 50 ? rows[rows.length - 1] : undefined;
  return { cards, next: last ? { createdAt: last.created_at, id: last.id } : null };
}

/**
 * What the manager and the upload worker read (`GET /api/admin/galleries/[id]`): the gallery without
 * its sealed password, its settings with defaults, its sets, the processing profile and, for an image
 * watermark snapshot, the URL it loads from (Phase 4's `watermarkImageUrl`; never a presigned GET).
 */
export async function galleryView(detail: GalleryDetail) {
  const { settingsParsed, sets, settings: _raw, ...gallery } = detail;
  const watermark = settingsParsed.processing.watermark;
  const [imageUrl, unfinishedUploads, submittedSelections] = await Promise.all([
    watermark && watermark.kind === 'image' && typeof watermark.key === 'string' ? watermarkImageUrl(watermark.key) : null,
    countUnfinishedUploads(gallery.id),
    countSubmittedSelections(gallery.id),
  ]);
  return {
    ...gallery,
    settings: settingsParsed,
    sets: sets.map((s) => ({ id: s.id, name: s.name, position: s.position, photoCount: s.photo_count })),
    processing: settingsParsed.processing,
    watermark,
    imageUrl,
    /** `uploading` rows (<= 1000): the manager's "N unfinished uploads" banner (D5.9). */
    unfinishedUploads,
    /** Submitted client selections (plan p07 D7.19): the delete card warns they go with the gallery. */
    submittedSelections,
  };
}
