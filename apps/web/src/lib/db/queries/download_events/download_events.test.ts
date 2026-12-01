import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { batch, run, statement, type Statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';

import { makeGallery, makeVisitor } from '@/lib/testing/galleryHarness';

import { DOWNLOAD_EVENTS_PAGE, listGalleryDownloadEvents } from '.';

/** The Downloads tab's read (plan p09 D9.11): newest first, paged by `created_at|id`, with who and which set. */
let testDb: TestDb;
const opts = () => ({ db: testDb.db });

beforeAll(async () => {
  testDb = await createTestDb();
});
afterEach(() => testDb.reset());
afterAll(() => testDb.dispose());

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

function event(input: { galleryId: string; visitorId: string; createdAt: string; kind?: string; size?: string; setId?: string | null; photos?: number; bytes?: number; id?: string }): Statement {
  return statement(
    'INSERT INTO download_events (id, gallery_id, visitor_id, kind, size, set_id, photo_count, bytes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [input.id ?? crypto.randomUUID(), input.galleryId, input.visitorId, input.kind ?? 'single', input.size ?? 'full', input.setId ?? null, input.photos ?? 1, input.bytes ?? 0, input.createdAt, input.createdAt],
  );
}

describe('listGalleryDownloadEvents', () => {
  it('newest first, with the visitor’s name, email, Guest N and the set’s name; another gallery’s rows stay out', async () => {
    const g = await makeGallery(testDb.db);
    const other = await makeGallery(testDb.db, 'Other');
    const maria = await makeVisitor(testDb.db, g.id, { name: 'Maria', email: 'maria@example.com', now: at(0) });
    const guest = await makeVisitor(testDb.db, g.id, { name: null, now: at(1) });
    const stranger = await makeVisitor(testDb.db, other.id, { now: at(0) });
    await batch(
      [
        event({ galleryId: g.id, visitorId: maria.id, createdAt: at(2), kind: 'set', setId: g.setId, photos: 40, bytes: 1000 }),
        event({ galleryId: g.id, visitorId: guest.id, createdAt: at(3), size: 'web' }),
        event({ galleryId: other.id, visitorId: stranger.id, createdAt: at(4) }),
      ],
      opts(),
    );
    const rows = await listGalleryDownloadEvents({ galleryId: g.id, cursor: null }, opts());
    expect(rows.map((r) => [r.visitor_name, r.visitor_email, r.guest_no, r.kind, r.size, r.set_name, r.photo_count, r.bytes])).toEqual([
      [null, null, 1, 'single', 'web', null, 1, 0],
      ['Maria', 'maria@example.com', null, 'set', 'full', 'Photos', 40, 1000],
    ]);
  });

  it('pages by created_at then id, fetching one extra row to say there is more', async () => {
    const g = await makeGallery(testDb.db);
    const v = await makeVisitor(testDb.db, g.id, { now: at(0) });
    const same = at(10);
    const ids = ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'];
    await batch(
      [
        ...Array.from({ length: DOWNLOAD_EVENTS_PAGE + 3 }, (_, i) => event({ galleryId: g.id, visitorId: v.id, createdAt: at(20 + i) })),
        ...ids.map((id) => event({ galleryId: g.id, visitorId: v.id, createdAt: same, id })),
      ],
      opts(),
    );
    const first = await listGalleryDownloadEvents({ galleryId: g.id, cursor: null }, opts());
    expect(first).toHaveLength(DOWNLOAD_EVENTS_PAGE + 1);
    const last = first[DOWNLOAD_EVENTS_PAGE - 1]!;
    const second = await listGalleryDownloadEvents({ galleryId: g.id, cursor: { createdAt: last.created_at, id: last.id } }, opts());
    expect(second.map((r) => r.created_at)).toEqual([at(22), at(21), at(20), same, same]);
    expect(second.slice(3).map((r) => r.id)).toEqual([ids[1], ids[0]]);
    // A tie on created_at continues by id.
    const tie = await listGalleryDownloadEvents({ galleryId: g.id, cursor: { createdAt: same, id: ids[1]! } }, opts());
    expect(tie.map((r) => r.id)).toEqual([ids[0]]);
    expect(await listGalleryDownloadEvents({ galleryId: g.id, cursor: null, limit: 2 }, opts())).toHaveLength(3);
  });

  it('a deleted set reads as null', async () => {
    const g = await makeGallery(testDb.db);
    const v = await makeVisitor(testDb.db, g.id, { now: at(0) });
    const setId = crypto.randomUUID();
    await run(statement('INSERT INTO photo_sets (id, gallery_id, name, position) VALUES (?, ?, ?, ?)', [setId, g.id, 'Party', 2]), opts());
    await run(event({ galleryId: g.id, visitorId: v.id, createdAt: at(1), kind: 'set', setId }), opts());
    expect((await listGalleryDownloadEvents({ galleryId: g.id, cursor: null }, opts()))[0]!.set_name).toBe('Party');
    await run(statement('DELETE FROM photo_sets WHERE id = ?', [setId]), opts());
    expect((await listGalleryDownloadEvents({ galleryId: g.id, cursor: null }, opts()))[0]!.set_name).toBeNull();
  });
});
