import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { all, run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import { memoryMailer, type MemoryMailer } from '@repo/platform/memory/mailer';
import { flushDeferred, nudgeCount, resetTestPlatform, useTestPlatform } from '@repo/platform/testing/platform';

import { getGallery } from '@/lib/db/queries/galleries';
import { proofCookieName, deriveGalleryKeys, signProofCookie } from '@/lib/edge/gallery/access';
import { runDueJobs } from '@/lib/jobs/runner';
import { makeGallery, makeReadyPhotos, makeVisitor } from '@/lib/testing/galleryHarness';
import { jsonRequest, params } from '@/lib/testing/routeHarness';

import { POST as REOPEN } from '../reopen/route';
import { POST as SUBMIT } from './route';

/**
 * Submit and reopen (plan p07 D7.9, D7.13, D7.23): empty → 400; one email per submit, only when mail is
 * configured and only when the lock changed a row; reopen sends none and a resubmit emails again; what
 * the gallery asks is re-checked; the visitor's own selection only.
 */
const SECRET = new Uint8Array(32).fill(9);
const BASE_ENV = { SETTINGS_ENCRYPTION_KEY: btoa(String.fromCharCode(...SECRET)), HASH_SALT: 'salt', APP_NAME: 'North Light', ADMIN_EMAIL: 'owner@example.net', ADMIN_PASSWORD_HASH: 'pbkdf2-sha256$1$x$y' };
const MAIL_ENV = { NEXTJS_ENV: 'development', MAIL_FROM: 'studio@example.com', SMTP_HOST: '127.0.0.1', SMTP_SECURITY: 'none' };

let testDb: TestDb;
let mailer: MemoryMailer;
beforeAll(async () => {
  testDb = await createTestDb();
});
beforeEach(() => {
  useTestPlatform({ db: testDb.db, env: { ...BASE_ENV, ...MAIL_ENV } });
  mailer = memoryMailer();
});
afterEach(async () => {
  await flushDeferred();
  resetTestPlatform();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const opts = () => ({ db: testDb.db });

async function visitor(over: { hearts?: number; settings?: Record<string, unknown>; email?: string | null } = {}) {
  const { id, setId } = await makeGallery(testDb.db, 'Maria & Jonas');
  const photos = await makeReadyPhotos(testDb.db, id, setId, 3);
  if (over.settings) await run(statement('UPDATE galleries SET settings = json_patch(settings, ?) WHERE id = ?', [JSON.stringify(over.settings), id]), opts());
  const v = await makeVisitor(testDb.db, id, { hearts: photos.slice(0, over.hearts ?? 2), email: over.email });
  const keys = await deriveGalleryKeys(SECRET);
  const cookie = `${proofCookieName(id)}=${await signProofCookie(keys.proof, { galleryId: id, visitorId: v.id })}`;
  return { galleryId: id, visitorId: v.id, favouritesId: v.favouritesId, slug: (await getGallery(id, opts()))!.slug, photos, cookie };
}

const submit = (w: { slug: string; cookie: string }, body: Record<string, unknown> = {}) =>
  SUBMIT(jsonRequest(`/api/g/${w.slug}/selection/submit`, body, { cookie: w.cookie }), params({ slug: w.slug }));
const reopen = (w: { slug: string; cookie: string }) => REOPEN(jsonRequest(`/api/g/${w.slug}/selection/reopen`, {}, { cookie: w.cookie }), params({ slug: w.slug }));

const jobs = async () => (await all<{ payload: string }>(statement("SELECT payload FROM jobs WHERE kind = 'email'"), opts())).map((r) => JSON.parse(r.payload) as Record<string, unknown>);
const drain = () => runDueJobs({ trigger: 'nudge', clock: () => new Date(Date.now() + 60_000), mailerFor: () => mailer });

describe('POST /api/g/[slug]/selection/submit', () => {
  it('locks the selection with the note, queues one email to the studio, and the relay sends it', async () => {
    const w = await visitor();
    const res = await submit(w, { note: '  Thanks!‮\n\nThe second one is for the album.  ' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { selection: { submittedAt: string | null; submitCount: number; note: string | null }; count: number } };
    expect(body.data).toMatchObject({ count: 2, selection: { submitCount: 1, note: 'Thanks!\n\nThe second one is for the album.' } });
    expect(body.data.selection.submittedAt).not.toBeNull();
    expect(await jobs()).toMatchObject([{ template: 'proofing.submitted', to: { account: true }, params: { galleryId: w.galleryId, listId: w.favouritesId } }]);
    await flushDeferred();
    expect(nudgeCount()).toBe(1);
    expect(await drain()).toMatchObject({ done: 1 });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: { email: 'owner@example.net' }, subject: 'Maria & Jonas — a selection was submitted' });
    expect(mailer.sent[0]!.text).toContain('Maria submitted 2 photos.');
  });

  it('a second submit → 200 with the state, no second email', async () => {
    const w = await visitor();
    await submit(w);
    const again = await submit(w);
    expect(again.status).toBe(200);
    expect(await jobs()).toHaveLength(1);
  });

  it('empty (or only hidden photos) → 400 EMPTY_SELECTION, nothing queued', async () => {
    const empty = await visitor({ hearts: 0 });
    const res = await submit(empty);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ errorCode: 'EMPTY_SELECTION' });
    const hidden = await visitor({ hearts: 1 });
    await run(statement('UPDATE photos SET hidden = 1 WHERE id = ?', [hidden.photos[0]!]), opts());
    expect((await submit(hidden)).status).toBe(400);
    expect(await jobs()).toEqual([]);
  });

  it('mail not configured → submitted, no job', async () => {
    resetTestPlatform();
    useTestPlatform({ db: testDb.db, env: BASE_ENV });
    const w = await visitor();
    expect((await submit(w)).status).toBe(200);
    expect(await jobs()).toEqual([]);
  });

  it('what the gallery now asks is re-checked (D7.23): an email is needed → 409 IDENTITY_REQUIRED', async () => {
    const w = await visitor({ settings: { identify: 'email' } });
    const res = await submit(w);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ errorCode: 'IDENTITY_REQUIRED' });
    const ok = await visitor({ settings: { identify: 'email' }, email: 'maria@example.com' });
    expect((await submit(ok)).status).toBe(200);
  });

  it('a note over 1000 characters → 400; without the cookie → 401', async () => {
    const w = await visitor();
    expect((await submit(w, { note: 'x'.repeat(1001) })).status).toBe(400);
    expect((await submit({ slug: w.slug, cookie: '' })).status).toBe(401);
  });
});

describe('POST /api/g/[slug]/selection/reopen', () => {
  it('unlocks without an email; a resubmit emails again', async () => {
    const w = await visitor();
    await submit(w);
    const res = await reopen(w);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { selection: { submittedAt: string | null; reopenedAt: string | null; submitCount: number } } };
    expect(body.data.selection).toMatchObject({ submittedAt: null, submitCount: 1 });
    expect(body.data.selection.reopenedAt).not.toBeNull();
    expect(await jobs()).toHaveLength(1);
    expect((await submit(w)).status).toBe(200);
    const queued = await jobs();
    expect(queued).toHaveLength(2);
    // The relay sends one job per drain.
    await drain();
    await drain();
    expect(mailer.sent).toHaveLength(2);
  });

  it('a reopen before the relay ran: the first email fails for good (SELECTION_REOPENED), not sent', async () => {
    const w = await visitor();
    await submit(w);
    await reopen(w);
    expect(await drain()).toMatchObject({ failed: 1 });
    expect(mailer.sent).toEqual([]);
  });

  it('an open selection → 200, its state', async () => {
    const w = await visitor();
    const res = await reopen(w);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { selection: { submittedAt: null, reopenedAt: null }, count: 2 } });
  });
});
