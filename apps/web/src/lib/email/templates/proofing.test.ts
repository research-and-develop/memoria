import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { JobError } from '@/lib/jobs/types';
import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';

import { emailContext } from '../context';
import { proofingSubmittedTemplate, submittedSentence, type ProofingSubmittedValue } from './proofing';
import { loadAndRenderEmail } from './registry';

/** `proofing.submitted` (plan p07 D7.13): ids in the job, everything read at send time, no name in the subject. */
const CTX = emailContext({ name: 'North Light', siteUrl: 'https://photos.example.com' });
const TO = { email: 'owner@example.com' };

let testDb: TestDb;
const opts = () => ({ db: testDb.db });
beforeAll(async () => {
  testDb = await createTestDb();
});
beforeEach(() => useTestPlatform({ db: testDb.db, env: {} }));
afterEach(async () => {
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

async function submitted(over: { name?: string | null; email?: string | null; hearts?: number; hidden?: number; included?: number; note?: string } = {}) {
  const { id: galleryId, setId } = await makeGallery(testDb.db, 'Maria & Jonas');
  const photos = await makeReadyPhotos(testDb.db, galleryId, setId, Math.max(over.hearts ?? 3, 1));
  if (over.included) await run(statement('UPDATE galleries SET settings = json_patch(settings, ?) WHERE id = ?', [JSON.stringify({ proofing: { included: over.included } }), galleryId]), opts());
  const v = await makeVisitor(testDb.db, galleryId, { name: over.name, email: over.email, hearts: photos.slice(0, over.hearts ?? 3), submit: true });
  if (over.hidden) await run(statement(`UPDATE photos SET hidden = 1 WHERE id IN (SELECT photo_id FROM favorites WHERE list_id = ? LIMIT ?)`, [v.favouritesId, over.hidden]), opts());
  if (over.note) await run(statement('UPDATE favorite_lists SET note = ? WHERE id = ?', [over.note, v.favouritesId]), opts());
  return { galleryId, listId: v.favouritesId, visitorId: v.id };
}

const load = (params: { galleryId: string; listId: string }) => proofingSubmittedTemplate.load!(params, { opts: opts(), to: TO });

describe('proofing.submitted', () => {
  it.each([
    [{ galleryId: '9a11e700-0000-4000-8000-000000000001', listId: '9a11e700-0000-4000-8000-000000000002' }, true],
    [{ galleryId: '9a11e700-0000-4000-8000-000000000001' }, false],
    [{ galleryId: 'x', listId: '9a11e700-0000-4000-8000-000000000002' }, false],
    [null, false],
  ])('parses %j → %s (only ids reach the job)', (params, ok) => {
    const parsed = proofingSubmittedTemplate.parse(params);
    expect(parsed !== null).toBe(ok);
    if (parsed) expect(Object.keys(parsed).sort()).toEqual(['galleryId', 'listId']);
  });

  it('loads at send time: the visible count, the number included, the note', async () => {
    const s = await submitted({ hearts: 5, hidden: 1, included: 50, note: 'Thanks!' });
    expect(await load(s)).toEqual({ galleryId: s.galleryId, galleryTitle: 'Maria & Jonas', visitor: 'Maria', count: 4, included: 50, note: 'Thanks!' });
  });

  it.each([
    ['the name', { name: 'Maria', email: 'm@example.com' }, 'Maria'],
    ['else the email', { name: null, email: 'm@example.com' }, 'm@example.com'],
    ['else Guest N (D7.23)', { name: null, email: null }, 'Guest 1'],
  ])('the visitor label: %s', async (_label, who, expected) => {
    expect((await load(await submitted(who))).visitor).toBe(expected);
  });

  it('fails for good when the selection was reopened, or the gallery deleted', async () => {
    const s = await submitted();
    await run(statement('UPDATE favorite_lists SET submitted_at = NULL WHERE id = ?', [s.listId]), opts());
    await expect(load(s)).rejects.toMatchObject({ code: 'SELECTION_REOPENED', permanent: true });
    await run(statement('UPDATE galleries SET deleted_at = ? WHERE id = ?', [new Date().toISOString(), s.galleryId]), opts());
    const error = await load(s).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JobError);
    expect(error).toMatchObject({ code: 'GALLERY_GONE', permanent: true });
  });

  it('renders: no name in the subject; the name and the note as escaped text; the manager link', async () => {
    const s = await submitted({ name: '<b>Maria</b>', note: 'Line <script>x</script>\n\nSecond' });
    const email = await loadAndRenderEmail('proofing.submitted', s, CTX, { opts: opts(), to: TO });
    expect(email.subject).toBe('Maria & Jonas — a selection was submitted');
    expect(email.subject).not.toMatch(/<b>|Maria<\/b>/);
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<b>Maria</b>');
    expect(email.html).toContain('&lt;b&gt;Maria&lt;/b&gt;');
    expect(email.text).toContain('Line <script>x</script>');
    expect(email.text).toContain('Second');
    expect(email.html).toContain(`https://photos.example.com/admin/galleries/${s.galleryId}`);
  });

  it('without a website address: no link, still sent', () => {
    const value: ProofingSubmittedValue = { galleryId: 'g', galleryTitle: 'T', visitor: 'Maria', count: 2, included: null, note: null };
    const email = proofingSubmittedTemplate.render(value, emailContext({ name: 'North Light', siteUrl: null }));
    expect(email.text).not.toContain('/admin/galleries');
  });
});

describe('submittedSentence (D7.9: over is allowed, said plainly)', () => {
  it.each([
    [{ visitor: 'Maria', count: 48, included: 50 }, 'Maria submitted 48 photos (of 50 included).'],
    [{ visitor: 'Maria', count: 50, included: 50 }, 'Maria submitted 50 photos (of 50 included).'],
    [{ visitor: 'Maria', count: 52, included: 50 }, 'Maria submitted 52 photos: 2 over the 50 included.'],
    [{ visitor: 'Maria', count: 1, included: null }, 'Maria submitted 1 photo.'],
    [{ visitor: 'Ma‮ria', count: 3, included: null }, 'Maria submitted 3 photos.'],
    [{ visitor: '', count: 3, included: null }, 'A client submitted 3 photos.'],
  ])('%j → %s', (value, sentence) => {
    expect(submittedSentence(value)).toBe(sentence);
  });
});
