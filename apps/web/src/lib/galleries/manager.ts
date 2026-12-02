import 'server-only';

import { AppError } from '@repo/core/error';
import { batch, type Options, type Statement } from '@repo/db/client';

import { conditionalAuditStatement } from '@/lib/db/queries/audit_log';
import { countPageHearts } from '@/lib/db/queries/favorites';
import { listPageNoteStates } from '@/lib/db/queries/photo_comments';
import { listPageDownloadCounts } from '@/lib/db/queries/photo_downloads';
import { listPageRetouchCounts } from '@/lib/db/queries/retouch_requests';
import { bumpContentStatement, CHANGED, clearCoverStatement, coverDefaultStatement, galleryCountStatement, photosChangedAt, setCoverStatement, switchToCustomSortStatement } from '@/lib/db/queries/galleries';
import { deleteSetStatement, insertSetStatement, insertSplitSetStatement, recountSetsStatement, requireSplitSetsStatement, renameSetStatement, reorderSetsStatements } from '@/lib/db/queries/photo_sets';
import {
  bulkDeleteStatement,
  bulkHideStatement,
  bulkMoveStatement,
  getPhotos,
  lastListedPhoto,
  listSetPhotos,
  moveTakenRangeStatement,
  placePhotosStatement,
  renumberWithDropStatement,
  resortStatement,
  type PhotoRow,
} from '@/lib/db/queries/photos';
import { nudgeRelay } from '@/lib/jobs/enqueue';

import { adminThumbs } from './adminImages';
import { requireGallery } from './galleries';
import { lockedAgainst, PHOTO_LOCK_CONDITION, photoChangeGuard, type PhotoChange } from './photoDependents';
import { mediaPurgeJobStatement } from './purge';
import { endBound, keysBetween } from './orderKeys';
import type { SplitInput } from './parseManagerInput';
import { encodeCursor, NO_TAKEN } from './sortKey';

/**
 * The gallery manager's writes and reads (plan p05 T5.6): sets, the photo pages, bulk actions and the
 * cover. Each write is one batch with its own guards; the content version moves only when something
 * changed (D5.12); audits carry ids and counts only.
 */

const audit = (galleryId: string, summary: string, details: Record<string, unknown>) =>
  conditionalAuditStatement({ action: 'update', entity: 'galleries', entityId: galleryId, summary, details }, CHANGED.sql, []);

function refused(code: string, status: number, message: string): AppError {
  return new AppError(code, code, { status, message });
}

// ── sets ─────────────────────────────────────────────────────────────────────

export async function addSet(galleryId: string, name: string, opts?: Options): Promise<string> {
  await requireGallery(galleryId, opts);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const [insert] = await batch([insertSetStatement({ id, galleryId, name, now }), bumpContentStatement({ id: galleryId, now, when: CHANGED })], opts);
  if ((insert?.changes ?? 0) === 0) throw refused('TOO_MANY_SETS', 400, 'A gallery can have up to 50 sets.');
  return id;
}

export async function renameSet(galleryId: string, setId: string, name: string, opts?: Options): Promise<void> {
  const gallery = await requireGallery(galleryId, opts);
  if (!gallery.sets.some((s) => s.id === setId)) throw refused('NOT_FOUND', 404, 'This set does not exist.');
  const now = new Date().toISOString();
  await batch([renameSetStatement({ id: setId, galleryId, name, now }), bumpContentStatement({ id: galleryId, now, when: CHANGED })], opts);
}

export async function removeSet(galleryId: string, setId: string, opts?: Options): Promise<void> {
  const gallery = await requireGallery(galleryId, opts);
  if (!gallery.sets.some((s) => s.id === setId)) throw refused('NOT_FOUND', 404, 'This set does not exist.');
  const now = new Date().toISOString();
  const [deleted] = await batch([deleteSetStatement({ id: setId, galleryId }), bumpContentStatement({ id: galleryId, now, when: CHANGED })], opts);
  if ((deleted?.changes ?? 0) === 0) {
    throw refused('SET_NOT_EMPTY', 409, gallery.sets.length <= 1 ? 'A gallery keeps at least one set.' : 'Photos are still in this set, or being removed: try again in a few minutes.');
  }
}

/** The whole order (every set id of the gallery, once). */
export async function reorderSets(galleryId: string, orderedIds: readonly string[], opts?: Options): Promise<void> {
  const gallery = await requireGallery(galleryId, opts);
  const known = new Set(gallery.sets.map((s) => s.id));
  if (orderedIds.length !== known.size || new Set(orderedIds).size !== orderedIds.length || !orderedIds.every((id) => known.has(id))) {
    throw new AppError('Bad order', 'INVALID_PARAMS', { status: 400, field: 'ids', message: 'Send every set of the gallery once, in the new order.' });
  }
  const now = new Date().toISOString();
  await batch([...reorderSetsStatements({ galleryId, orderedIds, now }), bumpContentStatement({ id: galleryId, now })], opts);
}

// ── photos ───────────────────────────────────────────────────────────────────

export type ManagerPhoto = {
  id: string;
  filename: string;
  width: number;
  height: number;
  color: string;
  hidden: boolean;
  status: PhotoRow['status'];
  /** The thumbnail URL (public media domain, or the dev read route), or null without either. */
  thumbUrl: string | null;
  /** How many visitors have it in their favourites (plan p07 D7.19: the grid's heart badge). */
  hearts: number;
  /** Visitor notes on it (D7.19): an unread one, all read, or none. */
  notes: 'unread' | 'read' | 'none';
  /** Single downloads of it (plan p09 D9.7, D9.11: the grid's download badge; ZIPs are not counted per photo). */
  downloads: number;
  /** How many retouch kinds visitors asked for (plan p07 D7.19: the grid's retouch mark). */
  retouch: number;
  /** The current rev: a replace names the rev it was matched against (plan p05 M5, D5.27). */
  rev: string;
  /** Replaced with an edited version (plan p05 T5.12: the grid's *Edited* badge, manager only). */
  edited: boolean;
};

export async function listManagerPhotos(
  galleryId: string,
  input: { setId: string; after: string | null; hiddenOnly?: boolean },
  opts?: Options,
): Promise<{ photos: ManagerPhoto[]; next: string | null }> {
  const gallery = await requireGallery(galleryId, opts);
  if (!gallery.sets.some((s) => s.id === input.setId)) throw refused('NOT_FOUND', 404, 'This set does not exist.');
  const rows = await listSetPhotos({ galleryId, setId: input.setId, after: input.after, hiddenOnly: input.hiddenOnly }, opts);
  const thumbs = adminThumbs();
  const thumbUrl = async (p: PhotoRow) => (p.status === 'ready' ? thumbs(gallery, { id: p.id, rev: p.rev, ext: p.derivative_ext }) : null);
  // The page's heart, note, download and retouch badges: four grouped reads, each bounded by its first and last sort key (D7.19, p09 D9.11).
  const hearts = new Map<string, number>();
  const notes = new Map<string, 'unread' | 'read'>();
  const downloads = new Map<string, number>();
  const retouch = new Map<string, number>();
  if (rows.length > 0) {
    const page = { galleryId, setId: input.setId, from: rows[0]!.sort_key, to: rows[rows.length - 1]!.sort_key };
    const [counted, noted, saved, asked] = await Promise.all([
      countPageHearts(page, opts),
      listPageNoteStates(page, opts),
      listPageDownloadCounts(page, opts),
      listPageRetouchCounts(page, opts),
    ]);
    for (const h of counted) hearts.set(h.photo_id, h.hearts);
    for (const n of noted) notes.set(n.photo_id, n.unread ? 'unread' : 'read');
    for (const d of saved) downloads.set(d.photo_id, d.count);
    for (const r of asked) retouch.set(r.photo_id, r.kinds);
  }
  const photos = await Promise.all(
    rows.map(async (p) => ({
      id: p.id,
      filename: p.filename,
      width: p.width,
      height: p.height,
      color: p.color,
      hidden: p.hidden,
      status: p.status,
      thumbUrl: await thumbUrl(p),
      hearts: hearts.get(p.id) ?? 0,
      notes: notes.get(p.id) ?? ('none' as const),
      downloads: downloads.get(p.id) ?? 0,
      retouch: retouch.get(p.id) ?? 0,
      rev: p.rev,
      edited: p.replaced_at !== null,
    })),
  );
  const last = rows.length === 200 ? rows[rows.length - 1] : undefined;
  return { photos, next: last ? encodeCursor(last.sort_key) : null };
}

export type BulkAction = { action: 'move'; setId: string } | { action: 'hide' } | { action: 'show' } | { action: 'delete' };

/**
 * A bulk action on ≤ 90 of this gallery's ready photos (D5.13, D5.24): the guard hook first, then one
 * batch — the change, its audit only if it changed something, the cover cleared if it is no longer
 * visible, the touched sets recounted, the gallery recounted, the cover default, the guarded bump and,
 * for a delete, the `media.purge` job (at most one pending). Returns how many photos changed.
 */
export async function bulkPhotos(galleryId: string, ids: readonly string[], bulk: BulkAction, opts?: Options): Promise<number> {
  const gallery = await requireGallery(galleryId, opts);
  if (bulk.action === 'move' && !gallery.sets.some((s) => s.id === bulk.setId)) {
    throw new AppError('Set of another gallery', 'INVALID_SET', { status: 400, field: 'setId', message: 'Choose a set of this gallery.' });
  }
  await photoChangeGuard(ids, bulk.action as PhotoChange, opts);
  const unless = lockedAgainst(bulk.action as PhotoChange) ? PHOTO_LOCK_CONDITION : undefined;
  const before = await getPhotos({ galleryId, ids }, opts);
  const touchedSets = [...new Set([...before.map((p) => p.set_id), ...(bulk.action === 'move' ? [bulk.setId] : [])])];
  const batchNow = new Date().toISOString();
  const change: Statement =
    bulk.action === 'move'
      ? bulkMoveStatement({ galleryId, ids, setId: bulk.setId, batchNow })
      : bulk.action === 'delete'
        ? bulkDeleteStatement({ galleryId, ids, batchNow, unless })
        : bulkHideStatement({ galleryId, ids, hidden: bulk.action === 'hide', batchNow, unless });
  const statements: Statement[] = [
    change,
    audit(galleryId, `Photos: ${bulk.action}`, { event: `photos.${bulk.action}`, count: ids.length }),
    clearCoverStatement(galleryId),
    ...(touchedSets.length > 0 ? [recountSetsStatement({ galleryId, setIds: touchedSets })] : []),
    galleryCountStatement(galleryId),
    coverDefaultStatement(galleryId),
    bumpContentStatement({ id: galleryId, now: batchNow, when: photosChangedAt(galleryId, batchNow) }),
    ...(bulk.action === 'delete' ? [mediaPurgeJobStatement(new Date(batchNow))] : []),
  ];
  const [result] = await batch(statements, opts);
  const changed = result?.changes ?? 0;
  if (bulk.action === 'delete' && changed > 0) nudgeRelay();
  return changed;
}

/** *Set as cover*: a visible ready photo of this gallery (else 400 `INVALID_COVER`). */
export async function setCover(galleryId: string, photoId: string, opts?: Options): Promise<void> {
  const gallery = await requireGallery(galleryId, opts);
  if (gallery.cover_photo_id === photoId) return;
  const now = new Date().toISOString();
  const [result] = await batch(
    [setCoverStatement({ galleryId, photoId, now }), bumpContentStatement({ id: galleryId, now, when: CHANGED }), audit(galleryId, 'Changed the cover', { event: 'cover' })],
    opts,
  );
  if ((result?.changes ?? 0) === 0) throw refused('INVALID_COVER', 400, 'Choose a visible photo of this gallery as the cover.');
}

/** A refused split: a move into a set that was not created, or the all-or-nothing check. */
const isSplitRefusal = (error: unknown) => error instanceof Error && /FOREIGN KEY constraint failed|NOT NULL constraint failed: photo_sets/.test(error.message);

/**
 * Auto-split a set by capture time (plan p05 T5.11, Open question 14e), in ONE batch: a guarded insert per
 * new set (the source set must still hold what the client grouped), then a range move per group
 * (`from <= taken_key < next from`, the last up to `~`: photos without a capture time stay), the
 * recount of the touched sets, the cache bump and the audit row. A changed source set (or the 50-set
 * cap) skips the inserts, and `requireSplitSetsStatement` then fails the batch, so D1 undoes all of it:
 * a split never half-happens. 409 `SPLIT_STALE` or `TOO_MANY_SETS` then.
 */
export async function splitSet(galleryId: string, input: SplitInput, opts?: Options): Promise<{ id: string; name: string }[]> {
  const gallery = await requireGallery(galleryId, opts);
  if (!gallery.sets.some((s) => s.id === input.sourceSetId)) throw refused('NOT_FOUND', 404, 'This set does not exist.');
  const now = new Date().toISOString();
  const sets = input.groups.map((g) => ({ id: crypto.randomUUID(), name: g.name, from: g.from }));
  const guard = { sourceSetId: input.sourceSetId, expectCount: input.expect.count, expectMaxTakenKey: input.expect.maxTakenKey };
  const statements: Statement[] = [
    ...sets.map((s) => insertSplitSetStatement({ id: s.id, galleryId, name: s.name, now, ...guard })),
    requireSplitSetsStatement(sets.map((s) => s.id)),
    ...sets.map((s, i) => moveTakenRangeStatement({ galleryId, sourceSetId: input.sourceSetId, toSetId: s.id, from: s.from, before: sets[i + 1]?.from ?? NO_TAKEN, batchNow: now })),
    recountSetsStatement({ galleryId, setIds: [input.sourceSetId, ...sets.map((s) => s.id)] }),
    bumpContentStatement({ id: galleryId, now, when: photosChangedAt(galleryId, now) }),
    conditionalAuditStatement(
      { action: 'update', entity: 'galleries', entityId: galleryId, summary: 'Split a set by capture time', details: { sets: sets.length } },
      'EXISTS (SELECT 1 FROM photo_sets WHERE id = ?)',
      [sets[0]!.id],
    ),
  ];
  try {
    await batch(statements, opts);
  } catch (error) {
    if (!isSplitRefusal(error)) throw error;
    // Nothing was written (D1 undid the batch): say why.
    const after = await requireGallery(galleryId, opts);
    if (after.sets.length + sets.length > 50) throw refused('TOO_MANY_SETS', 409, 'A gallery can have up to 50 sets: this split would pass it.');
    throw refused('SPLIT_STALE', 409, 'The set changed while you were choosing. Look at the photos again before splitting.');
  }
  return sets.map(({ id, name }) => ({ id, name }));
}

/** `toEnd`: after the set's last photo, wherever it is (the screen may not have loaded it); then `after` and `before` are null. */
export type DropInput = { setId: string; ids: string[]; after: string | null; before: string | null; toEnd?: boolean };

/**
 * A drop in the grid (plan p05 T5.13, Open question 16a–c): ≤ 90 ready photos of one set placed together
 * between two neighbours, in ONE batch with its cache bump and audit.
 * - In Custom order only the moved photos' keys change (`keysBetween`); when no short key fits, the set
 *   is renumbered with the drop applied.
 * - In Filename or Capture-time order the drop switches the gallery to Custom: the set is renumbered with
 *   the drop applied, the sort written, then every other set renumbered in its current order.
 * A drop made on a stale screen (the neighbours moved, or a photo arrived between them) writes nothing:
 * 409 `ORDER_STALE`. Returns whether the gallery switched to Custom.
 */
export async function dropPhotos(galleryId: string, input: DropInput, opts?: Options): Promise<{ switched: boolean }> {
  const gallery = await requireGallery(galleryId, opts);
  if (!gallery.sets.some((s) => s.id === input.setId)) throw refused('NOT_FOUND', 404, 'This set does not exist.');
  const stale = () => refused('ORDER_STALE', 409, 'The photos changed while you were moving them. Look again and move them once more.');
  if (input.toEnd) input = { ...input, after: (await lastListedPhoto({ galleryId, setId: input.setId, exclude: input.ids }, opts))?.id ?? null, before: null };
  const neighbourIds = [input.after, input.before].filter((id): id is string => id !== null);
  const neighbours = await getPhotos({ galleryId, ids: neighbourIds }, opts);
  const keyOf = (id: string | null) => (id === null ? null : neighbours.find((p) => p.id === id && p.set_id === input.setId)?.sort_key);
  const afterKey = keyOf(input.after);
  const beforeKey = keyOf(input.before);
  if (afterKey === undefined || beforeKey === undefined) throw stale();

  const now = new Date().toISOString();
  const drop = { galleryId, setId: input.setId, ids: input.ids, after: input.after, before: input.before, batchNow: now };
  const custom = gallery.settingsParsed.sort === 'custom';
  const keys = custom ? keysBetween(afterKey, input.before === null ? endBound(afterKey) : beforeKey, input.ids) : null;
  const moved = photosChangedAt(galleryId, now);
  const statements: Statement[] = [
    keys ? placePhotosStatement({ ...drop, keys, afterKey, beforeKey }) : renumberWithDropStatement(drop),
    ...(custom ? [] : [switchToCustomSortStatement({ id: galleryId, now, when: moved }), resortStatement(galleryId)]),
    bumpContentStatement({ id: galleryId, now, when: moved }),
    conditionalAuditStatement(
      { action: 'update', entity: 'galleries', entityId: galleryId, summary: 'Moved photos', details: { event: 'photos.order', count: input.ids.length, switched: !custom } },
      moved.sql,
      [...moved.params],
    ),
  ];
  const [result] = await batch(statements, opts);
  if ((result?.changes ?? 0) === 0) throw stale();
  return { switched: !custom };
}
