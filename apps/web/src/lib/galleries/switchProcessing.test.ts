import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { all, batch, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';

import { getGallery, softDeleteGalleryStatement } from '@/lib/db/queries/galleries';
import { makeGallery } from '@/lib/testing/galleryHarness';

import { gallerySettingsOf } from './galleries';
import { switchProcessingStatements } from './switchProcessing';

/** The processing switch (plan p05 M5, T5.15, D5.31): one statement and its audit, a new profile id. */
let testDb: TestDb;
const opts = () => ({ db: testDb.db });

beforeAll(async () => {
  testDb = await createTestDb();
});
afterEach(() => testDb.reset());
afterAll(() => testDb.dispose());

const SHARING = { display: { longEdge: 2560, quality: 85 }, thumb: { longEdge: 800, quality: 70 }, watermark: null, ext: 'webp' as const };
const audits = (id: string) =>
  all<{ summary: string; details: string }>(statement(`SELECT summary, details FROM audit_log WHERE entity_id = ? AND summary LIKE '%processing%'`, [id]), opts());

describe('switchProcessingStatements', () => {
  it('a new gallery has a profile id; the switch writes the profile with a NEW id, the purpose, and bumps content_version', async () => {
    const g = await makeGallery(testDb.db);
    const before = (await getGallery(g.id, opts()))!;
    const oldId = gallerySettingsOf(before).processing.id;
    expect(oldId).toMatch(/^[a-z2-9]{8}$/);

    const { profileId, statements } = switchProcessingStatements({ galleryId: g.id, profile: SHARING, purpose: 'sharing', now: new Date() });
    expect(statements).toHaveLength(2);
    const results = await batch(statements, opts());
    expect(results.map((r) => r.changes > 0)).toEqual([true, true]);

    const after = (await getGallery(g.id, opts()))!;
    expect(profileId).not.toBe(oldId);
    expect(gallerySettingsOf(after).processing).toEqual({ id: profileId, ...SHARING });
    expect(after.purpose).toBe('sharing');
    expect(after.content_version).toBe(before.content_version + 1);
    // The rest of the settings is untouched.
    expect(gallerySettingsOf(after).accent).toBe(gallerySettingsOf(before).accent);

    const [audit] = await audits(g.id);
    expect(audit!.summary).toBe('Changed the processing profile');
    expect(JSON.parse(audit!.details)).toEqual({ event: 'processing', purpose: 'sharing' });
    expect(audit!.details).not.toContain('2560');
  });

  it('without a purpose the purpose stays; a profile passed with its old id still gets a new one', async () => {
    const g = await makeGallery(testDb.db);
    const old = gallerySettingsOf((await getGallery(g.id, opts()))!).processing;
    const { profileId, statements } = switchProcessingStatements({ galleryId: g.id, profile: old, now: new Date() });
    expect(profileId).not.toBe(old.id);
    await batch(statements, opts());
    const after = (await getGallery(g.id, opts()))!;
    expect(after.purpose).toBe('selection');
    expect(gallerySettingsOf(after).processing.id).toBe(profileId);
  });

  it('a deleted gallery: 0 changes and no audit', async () => {
    const g = await makeGallery(testDb.db);
    await run(softDeleteGalleryStatement({ id: g.id, now: new Date().toISOString() }), opts());
    const results = await batch(switchProcessingStatements({ galleryId: g.id, profile: SHARING, now: new Date() }).statements, opts());
    expect(results.map((r) => r.changes)).toEqual([0, 0]);
    expect(await audits(g.id)).toEqual([]);
  });
});
