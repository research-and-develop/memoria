import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, batch, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { getPlatform } from '@repo/platform/current';
import { memoryMailer } from '@repo/platform/memory/mailer';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { insertGalleryStatement } from '@/lib/db/queries/galleries';
import { at, galleryInsert, photoUpload, uuid } from '@/lib/db/queries/galleries/testFixtures';
import { insertSetStatement } from '@/lib/db/queries/photo_sets';
import { bulkDeleteStatement, insertUploadingPhotoStatement, markReadyStatement, PURGE_BATCH, type PhotoUpload } from '@/lib/db/queries/photos';
import { housekeepingJob } from '@/lib/jobs/housekeeping';
import { jobStatement } from '@/lib/jobs/enqueue';
import { runDueJobs } from '@/lib/jobs/runner';
import { makeVisitor } from '@/lib/testing/galleryHarness';

import { photoKeys } from './keys';
import { mediaPurgeIfNeededStatement, mediaPurgeJob } from './purge';

let testDb: TestDb;
beforeAll(async () => {
  testDb = await createTestDb();
});
beforeEach(() => useTestPlatform({ db: testDb.db }));
afterEach(async () => {
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const DAY = 24 * 60;
const NOW = new Date(Date.parse(at(3 * DAY)));
const runJobs = () => runDueJobs({ mailerFor: () => memoryMailer(), trigger: 'cron', clock: () => NOW });
const jobs = () => all<{ kind: string; status: string }>(statement('SELECT kind, status FROM jobs ORDER BY created_at, kind'));
const photoIds = async () => (await all<{ id: string }>(statement('SELECT id FROM photos ORDER BY id'))).map((r) => r.id);

async function gallery() {
  const g = galleryInsert();
  const setId = uuid('5e7');
  await batch([insertGalleryStatement(g), insertSetStatement({ id: setId, galleryId: g.id, name: 'Photos', now: at(0) })]);
  return { id: g.id, setId };
}

/** A photo with its three objects stored. */
async function stored(p: PhotoUpload, ready: boolean) {
  await run(insertUploadingPhotoStatement(p));
  if (ready) await run(markReadyStatement({ galleryId: p.galleryId, id: p.id, batchNow: p.now }));
  const keys = photoKeys({ id: p.id, gallery_id: p.galleryId, content_type: p.contentType, rev: p.rev, derivative_ext: p.derivativeExt });
  await getPlatform().blobs('originals').put(keys.original, new Uint8Array([1]), { contentType: p.contentType });
  await getPlatform().blobs('media').put(keys.thumb, new Uint8Array([1]), { contentType: 'image/webp' });
  await getPlatform().blobs('media').put(keys.display, new Uint8Array([1]), { contentType: 'image/webp' });
  return keys;
}

const enqueuePurge = () => run(jobStatement(mediaPurgeJob, {}, { now: NOW }).statement);

describe('media.purge', () => {
  it('removes deleted photos and stale uploads (objects in both buckets, then rows); keeps ready and fresh ones', async () => {
    const { id, setId } = await gallery();
    const keep = photoUpload(id, setId, { now: at(3 * DAY - 10) });
    const fresh = photoUpload(id, setId, { now: at(3 * DAY - 60) });
    const stale = photoUpload(id, setId, { now: at(0) });
    const deleted = photoUpload(id, setId, { now: at(DAY) });
    const keepKeys = await stored(keep, true);
    await stored(fresh, false);
    const staleKeys = await stored(stale, false);
    const deletedKeys = await stored(deleted, true);
    await run(bulkDeleteStatement({ galleryId: id, ids: [deleted.id], batchNow: at(2 * DAY) }));

    await enqueuePurge();
    expect(await runJobs()).toMatchObject({ done: 1 });
    expect(await photoIds()).toEqual([keep.id, fresh.id].sort());
    for (const k of [staleKeys, deletedKeys]) {
      expect(await getPlatform().blobs('originals').head(k.original)).toBeNull();
      expect(await getPlatform().blobs('media').head(k.display)).toBeNull();
    }
    expect(await getPlatform().blobs('originals').head(keepKeys.original)).not.toBeNull();
  });

  it('deletes a photo’s thumbnail and display copy from BOTH buckets, whatever the gallery’s delivery is now (D6.21)', async () => {
    const { id, setId } = await gallery();
    const deleted = photoUpload(id, setId, { now: at(DAY) });
    const keys = await stored(deleted, true);
    // As if stored while the gallery was protected: the derivatives sit in the private bucket too.
    await getPlatform().blobs('originals').put(keys.thumb, new Uint8Array([1]), { contentType: 'image/webp' });
    await getPlatform().blobs('originals').put(keys.display, new Uint8Array([1]), { contentType: 'image/webp' });
    await run(bulkDeleteStatement({ galleryId: id, ids: [deleted.id], batchNow: at(2 * DAY) }));
    await enqueuePurge();
    expect(await runJobs()).toMatchObject({ done: 1 });
    for (const bucket of ['media', 'originals'] as const) {
      for (const key of [keys.thumb, keys.display]) expect(await getPlatform().blobs(bucket).head(key)).toBeNull();
    }
  });

  it('deletes a deleted photo’s hearts first (p07 D7.12); a live photo’s stay', async () => {
    const { id, setId } = await gallery();
    const gone = photoUpload(id, setId, { now: at(1) });
    const kept = photoUpload(id, setId, { now: at(1) });
    await stored(gone, true);
    await stored(kept, true);
    await makeVisitor(testDb.db, id, { hearts: [gone.id, kept.id], now: at(2) });
    await run(bulkDeleteStatement({ galleryId: id, ids: [gone.id], batchNow: at(3) }));
    await run(jobStatement(mediaPurgeJob, {}, { now: NOW }).statement);
    await runJobs();
    expect(await photoIds()).toEqual([kept.id]);
    expect(await all(statement('SELECT photo_id FROM favorites'))).toEqual([{ photo_id: kept.id }]);
  });

  it('chains a next run when it found a full batch, and never two pending', async () => {
    const { id, setId } = await gallery();
    const many = Array.from({ length: PURGE_BATCH + 1 }, () => photoUpload(id, setId, { now: at(0) }));
    await batch(many.map((p) => insertUploadingPhotoStatement(p)));
    await enqueuePurge();
    await runJobs();
    // 90 claimed and removed in the first run; the 91st waits for the chained run.
    expect(await photoIds()).toHaveLength(1);
    expect((await jobs()).filter((j) => j.kind === 'media.purge' && j.status === 'pending')).toHaveLength(1);
    await run(mediaPurgeIfNeededStatement(NOW));
    expect((await jobs()).filter((j) => j.kind === 'media.purge' && j.status === 'pending')).toHaveLength(1);
    await runJobs();
    expect(await photoIds()).toEqual([]);
  });
});

describe('housekeeping → media.purge', () => {
  it('enqueues a purge only when something waits and none is pending', async () => {
    const { id, setId } = await gallery();
    await run(mediaPurgeIfNeededStatement(NOW));
    expect(await jobs()).toEqual([]);
    await stored(photoUpload(id, setId, { now: at(0) }), false);
    await run(jobStatement(housekeepingJob, {}, { now: NOW }).statement);
    await runJobs();
    expect(await jobs()).toEqual(expect.arrayContaining([{ kind: 'housekeeping', status: 'done' }, { kind: 'media.purge', status: 'pending' }]));
  });
});

describe('media.purge: photo revisions (plan p05 M5, D5.27)', () => {
  const MIN = 60_000;
  const minutesAgo = (m: number) => new Date(NOW.getTime() - m * MIN).toISOString();
  const keysOf = (photoId: string, rev: string) => ({
    derivatives: [`galleries/x/${photoId}/${rev}/thumb.webp`, `galleries/x/${photoId}/${rev}/display.webp`],
    originals: [`galleries/x/${photoId}/${rev}/original.jpg`],
  });
  const revision = (photoId: string, galleryId: string, rev: string, state: 'pending' | 'retired', createdAt: string) =>
    statement(
      `INSERT INTO photo_revisions (photo_id, rev, gallery_id, state, kind, base_rev, declared, keys, created_at) VALUES (?, ?, ?, ?, 'replace', ?, ?, ?, ?)`,
      [photoId, rev, galleryId, state, state === 'pending' ? 'abcd2345' : null, state === 'pending' ? '{}' : null, JSON.stringify(keysOf(photoId, rev)), createdAt],
    );
  async function putKeys(k: { derivatives: string[]; originals: string[] }) {
    for (const key of k.originals) await getPlatform().blobs('originals').put(key, new Uint8Array([1]), { contentType: 'image/jpeg' });
    for (const key of k.derivatives) {
      await getPlatform().blobs('media').put(key, new Uint8Array([1]), { contentType: 'image/webp' });
      await getPlatform().blobs('originals').put(key, new Uint8Array([1]), { contentType: 'image/webp' });
    }
  }
  const gone = async (k: { derivatives: string[]; originals: string[] }) => {
    const heads = await Promise.all([
      ...k.originals.map((key) => getPlatform().blobs('originals').head(key)),
      ...k.derivatives.flatMap((key) => [getPlatform().blobs('media').head(key), getPlatform().blobs('originals').head(key)]),
    ]);
    return heads.every((h) => h === null);
  };
  const revisionRows = () => all<{ rev: string }>(statement('SELECT rev FROM photo_revisions ORDER BY rev'));
  const pendingPurges = () => all<{ run_after: string }>(statement(`SELECT run_after FROM jobs WHERE kind = 'media.purge' AND status = 'pending'`));

  it('sweeps a retired revision after an hour and a pending one after a day (objects, then rows); schedules itself for the next', async () => {
    const { id, setId } = await gallery();
    const p = photoUpload(id, setId, { now: at(1) });
    await stored(p, true);
    await batch([
      revision(p.id, id, 'retired2', 'retired', minutesAgo(61)),
      revision(p.id, id, 'young222', 'retired', minutesAgo(20)),
      revision(p.id, id, 'pending2', 'pending', minutesAgo(25 * 60)),
    ]);
    for (const rev of ['retired2', 'young222', 'pending2']) await putKeys(keysOf(p.id, rev));

    await enqueuePurge();
    expect(await runJobs()).toMatchObject({ done: 1 });
    expect(await gone(keysOf(p.id, 'retired2'))).toBe(true);
    expect(await gone(keysOf(p.id, 'pending2'))).toBe(true);
    expect(await gone(keysOf(p.id, 'young222'))).toBe(false);
    expect(await revisionRows()).toEqual([{ rev: 'young222' }]);
    // The young one is due 40 minutes from now: the run scheduled itself for then.
    expect(await pendingPurges()).toEqual([{ run_after: new Date(NOW.getTime() + 40 * MIN).toISOString() }]);
    expect(await photoIds()).toEqual([p.id]);
  });

  it('a purged photo takes its revisions and their objects with it', async () => {
    const { id, setId } = await gallery();
    const p = photoUpload(id, setId, { now: at(1) });
    const keys = await stored(p, true);
    await batch([revision(p.id, id, 'pending2', 'pending', minutesAgo(5)), revision(p.id, id, 'retired2', 'retired', minutesAgo(5))]);
    await putKeys(keysOf(p.id, 'pending2'));
    await putKeys(keysOf(p.id, 'retired2'));
    await run(bulkDeleteStatement({ galleryId: id, ids: [p.id], batchNow: at(2) }));

    await enqueuePurge();
    expect(await runJobs()).toMatchObject({ done: 1 });
    expect(await photoIds()).toEqual([]);
    expect(await revisionRows()).toEqual([]);
    expect(await gone(keysOf(p.id, 'pending2'))).toBe(true);
    expect(await gone(keysOf(p.id, 'retired2'))).toBe(true);
    expect(await getPlatform().blobs('originals').head(keys.original)).toBeNull();
    expect(await pendingPurges()).toEqual([]);
  });

  it('housekeeping enqueues a purge for a due revision, not for a young one', async () => {
    const { id, setId } = await gallery();
    const p = photoUpload(id, setId, { now: at(1) });
    await stored(p, true);
    await run(revision(p.id, id, 'young222', 'retired', minutesAgo(10)));
    await run(mediaPurgeIfNeededStatement(NOW));
    expect(await pendingPurges()).toEqual([]);
    await run(revision(p.id, id, 'retired2', 'retired', minutesAgo(90)));
    await run(mediaPurgeIfNeededStatement(NOW));
    expect(await pendingPurges()).toHaveLength(1);
  });
});
