import { batch } from '@repo/db/client';
import { getPlatform } from '@repo/platform/current';
import { logger } from '@repo/logger';

import { isUuid } from '@repo/core/validation';

import { conditionalAuditStatement } from '@/lib/db/queries/audit_log';
import { deleteGalleryStatement, getGallery } from '@/lib/db/queries/galleries';
import {
  deleteSweptRevisionsStatement,
  listPhotoRevisionKeys,
  listSweepableRevisions,
  nextRevisionSweepAt,
  PENDING_SWEEP_MS,
  RETIRED_SWEEP_MS,
} from '@/lib/db/queries/photo_revisions';
import { deletePurgedGallerySetsStatement } from '@/lib/db/queries/photo_sets';
import {
  claimStaleUploadsStatement,
  deletePhotosStatement,
  deletePurgedGalleryPhotosStatement,
  listGalleryPhotosForPurge,
  listPurgeablePhotos,
  PURGE_BATCH,
  type PurgeablePhoto,
} from '@/lib/db/queries/photos';
import { jobStatement, type JobCondition } from '@/lib/jobs/enqueue';
import type { JobKind } from '@/lib/jobs/types';

import { photoKeys } from './keys';
import { GALLERY_DEPENDENT_DELETES, PHOTO_DEPENDENT_DELETES } from './photoDependents';

/**
 * The purge jobs (plan p05 → Jobs, D5.17), run by the relay. RELAY-SAFE: query modules, `keys.ts`,
 * `photoDependents.ts` and the job helpers only (guard `relay-graph`). Row-driven: keys are derived
 * from rows, never from a bucket listing (no Class A `list` operations).
 */

/**
 * Deletes thumbnail and display keys from BOTH buckets (plan p06 D6.21), whatever the gallery's delivery
 * is now: the rows do not record the bucket, a delivery may have changed since (allowed once a gallery's
 * photos are all deleted, D6.22), and a delete of a missing key is harmless (one more call per page).
 */
export async function deleteDerivatives(keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return;
  const platform = getPlatform();
  await Promise.all([platform.blobs('media').delete([...keys]), platform.blobs('originals').delete([...keys])]);
}

/** An upload left `uploading` this long is abandoned (its PUT URLs expired after 10 minutes). */
export const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;

/**
 * The objects of photos about to be purged: each photo's original and derivatives, and every revision
 * it still has (plan p05 M5: a pending upload's new objects, a retired swap's old ones). Then the batch
 * deletes the revision rows with the other dependents.
 */
async function deletePhotoObjects(photos: readonly PurgeablePhoto[]): Promise<void> {
  const keys = photos.map(photoKeys);
  const revisions = await listPhotoRevisionKeys(photos.map((p) => p.id));
  await getPlatform()
    .blobs('originals')
    .delete([...keys.map((k) => k.original), ...revisions.flatMap((r) => r.keys.originals)]);
  await deleteDerivatives([...keys.flatMap((k) => [k.thumb, k.display]), ...revisions.flatMap((r) => r.keys.derivatives)]);
}

/**
 * `media.purge`'s revision step (D5.27): ≤ 90 revisions retired for an hour or abandoned for a day,
 * their objects first, then their rows (each only if unchanged since the read). Returns how many.
 */
async function sweepRevisions(now: Date): Promise<number> {
  const rows = await listSweepableRevisions({ now, limit: PURGE_BATCH });
  if (rows.length === 0) return 0;
  await getPlatform()
    .blobs('originals')
    .delete(rows.flatMap((r) => r.keys.originals));
  await deleteDerivatives(rows.flatMap((r) => r.keys.derivatives));
  await batch([deleteSweptRevisionsStatement(rows)]);
  return rows.length;
}

/** The earliest a self-scheduled `media.purge` runs again (no tight loop on a row that keeps changing). */
const MIN_RESCHEDULE_MS = 60 * 1000;

/** "No media.purge is waiting": at most one pending at a time, without a dedupe key (D5.17). */
export function noPendingMediaPurge(excludeJobId?: string): JobCondition {
  return excludeJobId
    ? { sql: `NOT EXISTS (SELECT 1 FROM jobs WHERE kind = 'media.purge' AND status = 'pending' AND id != ?)`, params: [excludeJobId] }
    : { sql: `NOT EXISTS (SELECT 1 FROM jobs WHERE kind = 'media.purge' AND status = 'pending')`, params: [] };
}

/**
 * `media.purge`: claims ≤ 90 stale uploads, sweeps ≤ 90 revisions (plan p05 M5), then removes ≤ 90 deleted
 * photos — their objects in both buckets first, then their dependents and rows in one batch. When it found
 * a full 90 it enqueues the next run in that batch (the cron picks it up within a minute; no nudge). Else,
 * while revisions wait for their hour (or day), it schedules itself for the first of them, unless a run is
 * already pending (then a photo delete meanwhile waits for that run).
 */
export const mediaPurgeJob: JobKind<Record<string, never>> = {
  kind: 'media.purge',
  version: 1,
  maxAttempts: 5,
  priority: 1,
  backoff: [5, 30, 120],
  parse: () => ({ ok: true, value: {} }),
  async run(_payload, ctx) {
    const now = ctx.now.toISOString();
    await batch([claimStaleUploadsStatement({ now, staleBefore: new Date(ctx.now.getTime() - STALE_UPLOAD_MS).toISOString() })]);
    const swept = await sweepRevisions(ctx.now);
    const photos = await listPurgeablePhotos({ limit: PURGE_BATCH });
    if (photos.length > 0) await deletePhotoObjects(photos);
    const ids = photos.map((p) => p.id);
    const more = photos.length === PURGE_BATCH || swept === PURGE_BATCH;
    const chain = (runAfter: Date) => jobStatement(mediaPurgeJob, {}, { now: ctx.now, runAfter, when: noPendingMediaPurge(ctx.jobId) }).statement;
    const statements = [
      ...(ids.length > 0 ? [...PHOTO_DEPENDENT_DELETES.map((build) => build(ids)), deletePhotosStatement(ids)] : []),
      ...(more ? [chain(ctx.now)] : []),
    ];
    if (statements.length > 0) await batch(statements);
    // Read after the batch: the photos just purged took their revisions with them.
    const due = more ? null : await nextRevisionSweepAt();
    const next = due ? new Date(Math.max(due.getTime(), ctx.now.getTime() + MIN_RESCHEDULE_MS)) : null;
    if (next) await batch([chain(next)]);
    logger.info({ event: 'purge_run', kind: 'media.purge', deleted: photos.length, swept, more, ...(next ? { next: next.toISOString() } : {}) });
  },
};

/** The job a photo delete enqueues in its batch: `media.purge`, unless one is already pending. */
export function mediaPurgeJobStatement(now: Date) {
  return jobStatement(mediaPurgeJob, {}, { now, when: noPendingMediaPurge() }).statement;
}

/**
 * The job a swap enqueues in its batch (plan p05 M5): `media.purge` once the retired keys are an hour
 * old (plus a minute), unless one is already pending (it schedules itself for them after its run).
 */
export function mediaPurgeLaterStatement(now: Date) {
  return jobStatement(mediaPurgeJob, {}, { now, runAfter: new Date(now.getTime() + RETIRED_SWEEP_MS + MIN_RESCHEDULE_MS), when: noPendingMediaPurge() }).statement;
}

/**
 * Housekeeping's step (daily): enqueue `media.purge` when there is something to purge — a deleted
 * photo, or an upload stale for 24 hours (both through ix_photos_purge), or a revision due for its sweep
 * (ix_photo_revisions_sweep) — and none is pending.
 */
export function mediaPurgeIfNeededStatement(now: Date) {
  const staleBefore = new Date(now.getTime() - STALE_UPLOAD_MS).toISOString();
  const retiredBefore = new Date(now.getTime() - RETIRED_SWEEP_MS).toISOString();
  const pendingBefore = new Date(now.getTime() - PENDING_SWEEP_MS).toISOString();
  const pending = noPendingMediaPurge();
  return jobStatement(
    mediaPurgeJob,
    {},
    {
      now,
      when: {
        sql: `${pending.sql} AND (EXISTS (SELECT 1 FROM photos WHERE status IN ('uploading', 'deleted') AND (status = 'deleted' OR updated_at < ?))
    OR EXISTS (SELECT 1 FROM photo_revisions WHERE state = 'retired' AND created_at < ?)
    OR EXISTS (SELECT 1 FROM photo_revisions WHERE state = 'pending' AND created_at < ?))`,
        params: [staleBefore, retiredBefore, pendingBefore],
      },
    },
  ).statement;
}

/** A soft-deleted gallery can be restored for this long; then `gallery.purge` removes it (D5.17). */
export const GALLERY_PURGE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export const galleryPurgeRef = (galleryId: string) => `gallery:${galleryId}`;

/** "No gallery.purge is alive for this gallery" (pending or running; `excludeJobId` = the running one itself). */
export function noLiveGalleryPurge(galleryId: string, excludeJobId?: string): JobCondition {
  const base = `NOT EXISTS (SELECT 1 FROM jobs WHERE kind = 'gallery.purge' AND ref = ? AND status IN ('pending', 'running')`;
  return excludeJobId
    ? { sql: `${base} AND id != ?)`, params: [galleryPurgeRef(galleryId), excludeJobId] }
    : { sql: `${base})`, params: [galleryPurgeRef(galleryId)] };
}

type GalleryPurgePayload = { galleryId: string; run: number };

/**
 * Every enqueue of `gallery.purge` (D5.17): conditional on none being alive for the gallery (and on
 * `extra`, e.g. "the soft delete in this batch happened"), no dedupe key, `ref = gallery:<id>`.
 */
export function galleryPurgeJobStatement(input: {
  galleryId: string;
  run: number;
  now: Date;
  runAfter: Date;
  excludeJobId?: string;
  extra?: JobCondition;
}) {
  const alive = noLiveGalleryPurge(input.galleryId, input.excludeJobId);
  const when: JobCondition = input.extra ? { sql: `${alive.sql} AND ${input.extra.sql}`, params: [...alive.params, ...input.extra.params] } : alive;
  const payload: GalleryPurgePayload = { galleryId: input.galleryId, run: input.run };
  return jobStatement(galleryPurgeJob, payload, { now: input.now, runAfter: input.runAfter, ref: galleryPurgeRef(input.galleryId), when }).statement;
}

/**
 * `gallery.purge` (D5.17): a gallery gone or restored → nothing to do; still inside its window (clock
 * skew, an early run) → re-enqueued for `deleted_at + 7 d`; else ≤ 90 of its photos (any status): their
 * objects, then dependents and rows in one batch whose every statement repeats "deleted, window passed".
 * A full page chains the next run; the last one deletes the sets and the gallery and audits it.
 */
export const galleryPurgeJob: JobKind<GalleryPurgePayload> = {
  kind: 'gallery.purge',
  version: 1,
  maxAttempts: 5,
  priority: 1,
  backoff: [5, 30, 120],
  parse(payload) {
    const { galleryId, run } = payload as { galleryId?: unknown; run?: unknown };
    return isUuid(galleryId) && typeof run === 'number' && Number.isInteger(run) && run >= 0
      ? { ok: true, value: { galleryId, run } }
      : { ok: false, unknown: false };
  },
  async run({ galleryId, run }, ctx) {
    const gallery = await getGallery(galleryId);
    if (!gallery || !gallery.deleted_at) {
      logger.info({ event: 'purge_run', kind: 'gallery.purge', galleryId, deleted: 0, more: false, skipped: gallery ? 'restored' : 'gone' });
      return;
    }
    const purgeBefore = new Date(ctx.now.getTime() - GALLERY_PURGE_AFTER_MS).toISOString();
    if (gallery.deleted_at > purgeBefore) {
      const runAfter = new Date(Date.parse(gallery.deleted_at) + GALLERY_PURGE_AFTER_MS);
      await batch([galleryPurgeJobStatement({ galleryId, run, now: ctx.now, runAfter, excludeJobId: ctx.jobId })]);
      logger.info({ event: 'purge_run', kind: 'gallery.purge', galleryId, deleted: 0, more: true, rescheduled: runAfter.toISOString() });
      return;
    }
    const photos = await listGalleryPhotosForPurge({ galleryId, limit: PURGE_BATCH });
    if (photos.length > 0) await deletePhotoObjects(photos);
    const ids = photos.map((p) => p.id);
    const rows = ids.length > 0 ? [...PHOTO_DEPENDENT_DELETES.map((build) => build(ids)), deletePurgedGalleryPhotosStatement({ galleryId, ids, purgeBefore })] : [];
    const more = photos.length === PURGE_BATCH;
    if (more) {
      await batch([...rows, galleryPurgeJobStatement({ galleryId, run: run + 1, now: ctx.now, runAfter: ctx.now, excludeJobId: ctx.jobId })]);
    } else {
      await batch([
        ...rows,
        ...GALLERY_DEPENDENT_DELETES.map((build) => build({ galleryId, purgeBefore })),
        deletePurgedGallerySetsStatement({ galleryId, purgeBefore }),
        deleteGalleryStatement({ id: galleryId, purgeBefore }),
        conditionalAuditStatement(
          { action: 'delete', entity: 'galleries', entityId: galleryId, summary: 'Purged a deleted gallery', details: { event: 'purged', runs: run + 1 } },
          'changes() > 0',
          [],
        ),
      ]);
    }
    logger.info({ event: 'purge_run', kind: 'gallery.purge', galleryId, deleted: photos.length, more });
  },
};

/**
 * Housekeeping's sweep (daily): `gallery.purge` for the galleries past their window that have none
 * alive (a purge that failed its last attempt self-heals the next day).
 */
export function galleryPurgeSweepStatements(galleryIds: readonly string[], now: Date) {
  return galleryIds.map((galleryId) => galleryPurgeJobStatement({ galleryId, run: 0, now, runAfter: now }));
}
