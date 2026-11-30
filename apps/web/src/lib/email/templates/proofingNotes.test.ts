import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { batch, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { softDeleteGalleryStatement } from '@/lib/db/queries/galleries';
import { NOTES_PER_DIGEST_CAP } from '@/lib/db/queries/photo_comments';
import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';

import { emailContext } from '../context';
import { digestDedupeKey, digestHour, notesSentence, proofingNotesTemplate } from './proofingNotes';
import { loadAndRenderEmail } from './registry';

/** `proofing.notes` (plan p07 D7.13): ids and the UTC hour in the job; counts, never the text or a name, in the email. */
const TO = { email: 'studio@example.com', name: 'North Light' };
const CTX = emailContext({ name: 'North Light', siteUrl: 'https://photos.example.com' });
const HOUR = '2026-11-27T10:00:00.000Z';
const at = (minutes: number) => new Date(Date.parse(HOUR) + minutes * 60_000).toISOString();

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

async function note(galleryId: string, photoId: string, visitorId: string, body: string, created: string, author: 'visitor' | 'studio' = 'visitor') {
  await run(
    statement('INSERT INTO photo_comments (id, gallery_id, photo_id, visitor_id, author, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      crypto.randomUUID(),
      galleryId,
      photoId,
      visitorId,
      author,
      body,
      created,
    ]),
    opts(),
  );
}

const load = (galleryId: string, hour = HOUR) => proofingNotesTemplate.load!({ galleryId, hour }, { opts: opts(), to: TO });

describe('the digest key', () => {
  it.each([
    ['2026-11-27T10:00:00.000Z', '2026-11-27T10:00:00.000Z'],
    ['2026-11-27T10:59:59.999Z', '2026-11-27T10:00:00.000Z'],
    ['2026-11-27T23:30:00.000Z', '2026-11-27T23:00:00.000Z'],
  ])('%s falls in the hour %s', (now, hour) => {
    expect(digestHour(new Date(now))).toBe(hour);
  });

  it('is one per gallery and hour', () => {
    expect(digestDedupeKey('g1', HOUR)).toBe(`proofing.notes:g1:${HOUR}`);
  });
});

describe('proofing.notes', () => {
  const id = '9a11e700-0000-4000-8000-000000000000';
  it.each([
    [{ galleryId: id, hour: HOUR }, true],
    [{ galleryId: id, hour: HOUR, body: 'x' }, true],
    [{ galleryId: 'nope', hour: HOUR }, false],
    [{ galleryId: id, hour: '2026-11-27T10:15:00.000Z' }, false],
    [{ galleryId: id }, false],
    [null, false],
  ])('parses %j → %s (only the id and the hour reach the job)', (params, ok) => {
    const parsed = proofingNotesTemplate.parse(params);
    expect(parsed !== null).toBe(ok);
    if (parsed) expect(Object.keys(parsed).sort()).toEqual(['galleryId', 'hour']);
  });

  it.each([
    [1, 1, '1 new note from 1 person on Maria & Jonas.'],
    [3, 2, '3 new notes from 2 people on Maria & Jonas.'],
    [NOTES_PER_DIGEST_CAP + 1, 40, `More than ${NOTES_PER_DIGEST_CAP} new notes from 40 people on Maria & Jonas.`],
  ])('%i notes from %i people → %s', (notes, people, sentence) => {
    expect(notesSentence({ notes, people, galleryTitle: 'Maria & Jonas' })).toBe(sentence);
  });

  it('counts the hour’s visitor notes at send time and says how many, never the text or a name', async () => {
    const g = await makeGallery(testDb.db, 'Maria & Jonas');
    const [a, b] = await makeReadyPhotos(testDb.db, g.id, g.setId, 2);
    const maria = await makeVisitor(testDb.db, g.id, { name: 'Maria' });
    const ana = await makeVisitor(testDb.db, g.id, { name: 'Ana' });
    await note(g.id, a!, maria.id, 'Brighter please', at(5));
    await note(g.id, b!, maria.id, 'Crop the left', at(20));
    await note(g.id, a!, ana.id, 'Love it', at(59));
    await note(g.id, a!, maria.id, 'Studio reply', at(30), 'studio');
    await note(g.id, a!, ana.id, 'Last hour', at(-1));
    await note(g.id, a!, ana.id, 'Next hour', at(60));

    expect(await load(g.id)).toEqual({ galleryId: g.id, galleryTitle: 'Maria & Jonas', notes: 3, people: 2 });
    const email = await loadAndRenderEmail('proofing.notes', { galleryId: g.id, hour: HOUR }, CTX, { opts: opts(), to: TO });
    expect(email.subject).toBe('Maria & Jonas — new notes from your client');
    expect(email.text).toContain('3 new notes from 2 people on Maria & Jonas.');
    expect(email.text).toContain(`https://photos.example.com/admin/galleries/${g.id}`);
    expect(`${email.subject} ${email.text} ${email.html}`).not.toMatch(/Brighter|Crop|Love it|Maria,|Ana/);
  });

  it('keeps control and bidi characters out of the subject', async () => {
    const g = await makeGallery(testDb.db, 'Maria‮ & Jonas\u0007');
    const email = proofingNotesTemplate.render({ galleryId: g.id, galleryTitle: 'Maria‮ & Jonas\u0007', notes: 1, people: 1 }, CTX);
    expect(email.subject).toBe('Maria & Jonas — new notes from your client');
  });

  it('fails for good when the gallery is gone or the hour has no note left', async () => {
    await expect(load('9a11e700-0000-4000-8000-000000000404')).rejects.toMatchObject({ code: 'GALLERY_GONE', permanent: true });
    const g = await makeGallery(testDb.db);
    await expect(load(g.id)).rejects.toMatchObject({ code: 'NO_NEW_NOTES', permanent: true });
    await batch([softDeleteGalleryStatement({ id: g.id, now: at(70) })], opts());
    await expect(load(g.id)).rejects.toMatchObject({ code: 'GALLERY_GONE', permanent: true });
  });
});
