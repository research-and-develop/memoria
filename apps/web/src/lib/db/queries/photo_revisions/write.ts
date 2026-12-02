import { statement, type Statement } from '@repo/db/client';

import { idPlaceholders, photoPurgeableSql } from '../photos/purgeable';
import { MAX_BULK_PHOTOS } from '../photos/types';

import { MAX_DECLARED_LENGTH, type RevisionKeys, type RevisionKind, type SweepableRevision } from './types';

/**
 * The writes of `photo_revisions` (plan p05 M5, D5.27): pure builders for the callers' batches.
 *
 * A replace or reprocess registers a PENDING row (the new `rev`) without touching `photos`. The complete
 * request's batch then runs, per photo, `swapPhotoRevisionStatement` (photos/write.ts), then
 * `retireSwappedStatement`, then `deletePendingAfterSwapStatement`: each chained on `changes() > 0` of the
 * statement before it, so a swap that loses (another rev won, or another photo holds the hash) retires
 * nothing and the live keys are never in a retired row.
 */

const json = (value: unknown, name: string, max?: number): string => {
  const text = JSON.stringify(value);
  if (max !== undefined && text.length > max) throw new Error(`${name}: over ${max} characters`);
  return text;
};

/**
 * Register (or re-register) a photo's pending revision. Only for a `ready` photo of this gallery whose
 * `rev` is still `baseRev`. A pending row already there is refreshed only when it is the SAME revision
 * (`rev`, `kind` and `keys` equal: a retried registration re-mints the same URLs, like D5.9); a different
 * one is left alone and nothing is returned, so the caller retires it first (`retirePendingStatement`).
 * `RETURNING rev`: one row when registered or refreshed, none otherwise.
 */
export function upsertPendingStatement(input: {
  photoId: string;
  galleryId: string;
  rev: string;
  kind: RevisionKind;
  baseRev: string;
  declared: Record<string, unknown>;
  keys: RevisionKeys;
  now: string;
}): Statement {
  return statement(
    `INSERT INTO photo_revisions (photo_id, rev, gallery_id, state, kind, base_rev, declared, keys, created_at)
  SELECT p.id, ?, p.gallery_id, 'pending', ?, ?, ?, ?, ? FROM photos p WHERE p.id = ? AND p.gallery_id = ? AND p.status = 'ready' AND p.rev = ?
  ON CONFLICT (photo_id) WHERE state = 'pending' DO UPDATE SET base_rev = excluded.base_rev, declared = excluded.declared, created_at = excluded.created_at
    WHERE photo_revisions.rev = excluded.rev AND photo_revisions.kind = excluded.kind AND photo_revisions.keys = excluded.keys
  RETURNING rev`,
    [
      input.rev,
      input.kind,
      input.baseRev,
      json(input.declared, 'upsertPendingStatement: declared', MAX_DECLARED_LENGTH),
      json(input.keys, 'keys'),
      input.now,
      input.photoId,
      input.galleryId,
      input.baseRev,
    ],
  );
}

/**
 * Give up a pending revision (a swap that lost, or one replaced by another kind): it becomes retired as
 * of now, so the sweep deletes the objects it may have uploaded an hour later.
 */
export function retirePendingStatement(input: { photoId: string; rev: string; now: string }): Statement {
  return statement(
    `UPDATE photo_revisions SET state = 'retired', base_rev = NULL, declared = NULL, created_at = ? WHERE photo_id = ? AND rev = ? AND state = 'pending'`,
    [input.now, input.photoId, input.rev],
  );
}

/**
 * Right after `swapPhotoRevisionStatement`: the keys it made obsolete become a retired row, only if the
 * swap changed the photo. `keys` are BOUND, computed from the photo as read before the batch (its `rev` was
 * `baseRev`, which the swap required): never an `INSERT … SELECT … FROM photos`, which would read the new
 * keys and have the sweep delete the live objects.
 */
export function retireSwappedStatement(input: {
  photoId: string;
  galleryId: string;
  baseRev: string;
  kind: RevisionKind;
  keys: RevisionKeys;
  now: string;
}): Statement {
  return statement(
    `INSERT INTO photo_revisions (photo_id, rev, gallery_id, state, kind, base_rev, declared, keys, created_at)
  SELECT ?, ?, ?, 'retired', ?, NULL, NULL, ?, ? WHERE changes() > 0`,
    [input.photoId, input.baseRev, input.galleryId, input.kind, json(input.keys, 'keys'), input.now],
  );
}

/** Right after `retireSwappedStatement`: the pending row is done, only if the retire happened. */
export function deletePendingAfterSwapStatement(input: { photoId: string; rev: string }): Statement {
  return statement(`DELETE FROM photo_revisions WHERE photo_id = ? AND rev = ? AND state = 'pending' AND changes() > 0`, [input.photoId, input.rev]);
}

/**
 * The sweep's delete (`media.purge`), after their objects are gone: these rows, each only if its
 * `created_at` is still the one read (a pending revision re-registered or retired meanwhile stays).
 */
export function deleteSweptRevisionsStatement(rows: readonly Pick<SweepableRevision, 'photo_id' | 'rev' | 'created_at'>[]): Statement {
  if (rows.length === 0 || rows.length > MAX_BULK_PHOTOS) throw new Error(`deleteSweptRevisionsStatement: 1–${MAX_BULK_PHOTOS} rows`);
  return statement(
    `DELETE FROM photo_revisions WHERE rowid IN (
    SELECT r.rowid FROM json_each(?) j JOIN photo_revisions r
      ON r.photo_id = json_extract(j.value, '$[0]') AND r.rev = json_extract(j.value, '$[1]') AND r.created_at = json_extract(j.value, '$[2]'))`,
    [JSON.stringify(rows.map((r) => [r.photo_id, r.rev, r.created_at]))],
  );
}

/**
 * The purges' dependent delete (`PHOTO_DEPENDENT_DELETES`): the revisions of these ≤ 90 photos, only while
 * each photo is still purgeable. The purge deletes their objects first (`listPhotoRevisionKeys`).
 */
export function deletePhotoRevisionsStatement(photoIds: readonly string[]): Statement {
  return statement(
    `DELETE FROM photo_revisions WHERE photo_id IN (${idPlaceholders('deletePhotoRevisionsStatement', photoIds.length, MAX_BULK_PHOTOS)}) AND ${photoPurgeableSql('photo_revisions.photo_id')}`,
    [...photoIds],
  );
}
