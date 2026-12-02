import { all, allRows, first, statement, type Options } from '@repo/db/client';

import { idPlaceholders } from '../photos/purgeable';
import { MAX_BULK_PHOTOS } from '../photos/types';

import {
  parseRevisionKeys,
  PENDING_SWEEP_MS,
  PHOTO_REVISION_COLUMNS,
  RETIRED_SWEEP_MS,
  toPhotoRevisionRow,
  type PhotoRevisionDbRow,
  type PhotoRevisionRow,
  type SweepableRevision,
} from './types';

type SweepDbRow = { photo_id: string; rev: string; keys: string; created_at: string };
const toSweepable = (row: SweepDbRow): SweepableRevision => ({ ...row, keys: parseRevisionKeys(row.keys) });

/** The pending revisions of these ≤ 90 photos of this gallery (through uq_photo_revisions_pending). */
export function getPendingRevisions(input: { galleryId: string; photoIds: readonly string[] }, opts?: Options): Promise<PhotoRevisionRow[]> {
  if (input.photoIds.length === 0) return Promise.resolve([]);
  return allRows<PhotoRevisionDbRow, PhotoRevisionRow>(
    statement(
      `SELECT ${PHOTO_REVISION_COLUMNS} FROM photo_revisions
  WHERE photo_id IN (${idPlaceholders('getPendingRevisions', input.photoIds.length, MAX_BULK_PHOTOS)}) AND state = 'pending' AND gallery_id = ?`,
      [...input.photoIds, input.galleryId],
    ),
    toPhotoRevisionRow,
    opts,
  );
}

/**
 * The revisions `media.purge` may delete now (D5.27): retired ones older than an hour first, then
 * pending ones abandoned for a day, oldest first, ≤ `limit` (≤ 90) in all. Two walks of
 * ix_photo_revisions_sweep.
 */
export async function listSweepableRevisions(input: { now: Date; limit: number }, opts?: Options): Promise<SweepableRevision[]> {
  const limit = Math.max(1, Math.min(input.limit, MAX_BULK_PHOTOS));
  const retiredBefore = new Date(input.now.getTime() - RETIRED_SWEEP_MS).toISOString();
  const pendingBefore = new Date(input.now.getTime() - PENDING_SWEEP_MS).toISOString();
  const rows = await all<SweepDbRow>(
    statement(
      `SELECT photo_id, rev, keys, created_at FROM (SELECT photo_id, rev, keys, created_at FROM photo_revisions WHERE state = 'retired' AND created_at < ? ORDER BY created_at LIMIT ?)
  UNION ALL
  SELECT photo_id, rev, keys, created_at FROM (SELECT photo_id, rev, keys, created_at FROM photo_revisions WHERE state = 'pending' AND created_at < ? ORDER BY created_at LIMIT ?)`,
      [retiredBefore, limit, pendingBefore, limit],
    ),
    opts,
  );
  return rows.slice(0, limit).map(toSweepable);
}

/**
 * When the next revision becomes sweepable (the earliest retired + 1 h or pending + 24 h), or null when
 * there is none: `media.purge` schedules itself for it. Two index lookups (min over ix_photo_revisions_sweep).
 */
export async function nextRevisionSweepAt(opts?: Options): Promise<Date | null> {
  const row = await first<{ retired: string | null; pending: string | null }>(
    statement(
      `SELECT (SELECT min(created_at) FROM photo_revisions WHERE state = 'retired') AS retired,
  (SELECT min(created_at) FROM photo_revisions WHERE state = 'pending') AS pending`,
      [],
    ),
    opts,
  );
  const due = [
    row?.retired ? Date.parse(row.retired) + RETIRED_SWEEP_MS : null,
    row?.pending ? Date.parse(row.pending) + PENDING_SWEEP_MS : null,
  ].filter((t): t is number => t !== null && Number.isFinite(t));
  return due.length > 0 ? new Date(Math.min(...due)) : null;
}

/** A purge page's photos can hold at most this many revision rows between them (sweeps run hourly). */
export const MAX_PHOTO_REVISION_KEYS = 500;

/**
 * Every revision of these ≤ 90 photos (pending or retired: the purges delete their objects before the
 * photo rows; through the primary key's first column), at most `MAX_PHOTO_REVISION_KEYS`.
 */
export async function listPhotoRevisionKeys(photoIds: readonly string[], opts?: Options): Promise<SweepableRevision[]> {
  if (photoIds.length === 0) return [];
  const rows = await all<SweepDbRow>(
    statement(
      `SELECT photo_id, rev, keys, created_at FROM photo_revisions WHERE photo_id IN (${idPlaceholders('listPhotoRevisionKeys', photoIds.length, MAX_BULK_PHOTOS)}) LIMIT ?`,
      [...photoIds, MAX_PHOTO_REVISION_KEYS],
    ),
    opts,
  );
  return rows.map(toSweepable);
}
