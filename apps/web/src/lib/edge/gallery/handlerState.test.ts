import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { run, statement } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';
import type { Db, Statement } from '@repo/platform/ports';

import { bumpContentStatement, getGallery, setDownloadPinStatement, unpublishStatement } from '../../db/queries/galleries';
import { makeGallery, makeReadyPhotos, makeVisitor } from '../../testing/galleryHarness';
import { galleryRoute } from '../routes';
import { deriveGalleryKeys, downloadCookieName, proofCookieName, signDownloadCookie, signPreviewToken, signProofCookie, type GalleryKeys } from './access';
import { NO_MEDIA, type EdgeGalleryDeps, type JsonCache } from './deps';
import { handleGalleryRequest } from './handler';
import { VIEW_SCRIPT_ID } from './inject';
import { GALLERY_MARKERS, GALLERY_PAGES } from './markers.mjs';
import type { GalleryPageView } from './view';

/**
 * The visitor's proofing state on the page (plan p07 D7.8; Tests → handler.test.ts additions): `me` in
 * the injected view and never in the cache; an `mp_` of another gallery ignored; `/data` without state;
 * filenames in the tuple only when the gallery shows them, and a settings change misses the cache.
 */
const SHELL = `<!DOCTYPE html>${GALLERY_MARKERS.html}><head>${GALLERY_MARKERS.head}</head><body>${GALLERY_MARKERS.root}></div>${GALLERY_MARKERS.bodyEnd}</html>`;
const NOW = new Date();

let testDb: TestDb;
let keys: GalleryKeys;
beforeAll(async () => {
  testDb = await createTestDb();
  keys = await deriveGalleryKeys(new Uint8Array(32).fill(7));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await testDb.reset();
});
afterAll(() => testDb.dispose());

const opts = () => ({ db: testDb.db });

function setup() {
  const entries = new Map<string, Response>();
  const cache: JsonCache = {
    match: async (key) => entries.get(key)?.clone(),
    put: async (key, response) => {
      entries.set(key, response.clone());
    },
  };
  const batches: Statement[][] = [];
  const db: Db = { ...testDb.db, batch: (s) => (batches.push([...s]), testDb.db.batch(s)), all: (s) => testDb.db.all(s), first: (s) => testDb.db.first(s), run: (s) => testDb.db.run(s) };
  const pending: Promise<unknown>[] = [];
  const deps: EdgeGalleryDeps = {
    db,
    media: NO_MEDIA,
    assets: async (path) => (path === GALLERY_PAGES.shell ? new Response(SHELL) : new Response('missing', { status: 404 })),
    cache,
    config: { mediaBaseUrl: 'https://media.example.test', keys, turnstileSiteKey: '', appName: 'Memoria', isDevelopment: false },
    now: () => NOW,
    waitUntil: (p) => {
      pending.push(p);
    },
  };
  return { deps, entries, batches, settle: () => Promise.all(pending.splice(0)) };
}

async function page(s: ReturnType<typeof setup>, path: string, cookie?: string) {
  const req = new Request(`https://gallery.example.test${path}`, { headers: cookie ? { cookie } : {} });
  const res = await handleGalleryRequest(req, galleryRoute(new URL(req.url).pathname, 'GET')!, s.deps);
  await s.settle();
  return res;
}

async function viewOf(res: Response): Promise<GalleryPageView> {
  const html = await res.text();
  const open = `<script id="${VIEW_SCRIPT_ID}" type="application/json">`;
  const start = html.indexOf(open);
  return JSON.parse(html.slice(start + open.length, html.indexOf('</script>', start))) as GalleryPageView;
}

async function world(settings?: Record<string, unknown>) {
  const { id: galleryId, setId } = await makeGallery(testDb.db, 'Maria & Jonas');
  const photos = await makeReadyPhotos(testDb.db, galleryId, setId, 3);
  if (settings) await run(statement('UPDATE galleries SET settings = json_patch(settings, ?) WHERE id = ?', [JSON.stringify(settings), galleryId]), opts());
  const visitor = await makeVisitor(testDb.db, galleryId, { name: 'Maria', email: 'maria@example.com', hearts: [photos[0]!, photos[1]!] });
  await run(statement("INSERT INTO retouch_requests (visitor_id, photo_id, kind, gallery_id) VALUES (?, ?, 'crop', ?)", [visitor.id, photos[0]!, galleryId]), opts());
  const slug = (await getGallery(galleryId, opts()))!.slug;
  const cookie = `${proofCookieName(galleryId)}=${await signProofCookie(keys.proof, { galleryId, visitorId: visitor.id })}`;
  return { galleryId, slug, photos, visitorId: visitor.id, cookie };
}

describe('the visitor state on the page', () => {
  it('a valid mp_ → me in the injected view (hearts, retouch, what the row holds); never in the cache', async () => {
    const w = await world();
    const s = setup();
    const view = await viewOf(await page(s, `/g/${w.slug}`, w.cookie));
    expect(view.proofing).toEqual({ mode: 'favourites', included: null, notes: true, retouch: true, filenames: false, identify: 'name', readOnly: false, turnstileSiteKey: '' });
    expect(view.me).toMatchObject({ name: 'Maria', email: 'maria@example.com', favourites: [w.photos[0], w.photos[1]].sort(), rejected: [], retouch: { [w.photos[0]!]: ['crop'] } });
    expect(view.me?.favourites.slice().sort()).toEqual([w.photos[0]!, w.photos[1]!].sort());
    // The state reads joined the FIRST batch (the gallery, the studio, then four state reads).
    expect(s.batches[0]).toHaveLength(6);
    expect(s.entries.size).toBeGreaterThan(0);
    for (const entry of s.entries.values()) {
      const text = await entry.clone().text();
      expect(text).not.toMatch(/Maria"|maria@example\.com|"me"|"favourites"/);
    }
  });

  it('a hidden hearted photo leaves the state (its row stays)', async () => {
    const w = await world();
    await run(statement('UPDATE photos SET hidden = 1 WHERE id = ?', [w.photos[1]!]), opts());
    await run(bumpContentStatement({ id: w.galleryId, now: NOW.toISOString() }), opts());
    const view = await viewOf(await page(setup(), `/g/${w.slug}`, w.cookie));
    expect(view.me?.favourites).toEqual([w.photos[0]!]);
  });

  it("an mp_ of another gallery, or a tampered one → no state; without mp_ no state read at all", async () => {
    const w = await world();
    const other = await world();
    const foreign = `${proofCookieName(w.galleryId)}=${other.cookie.split('=')[1]}`;
    expect((await viewOf(await page(setup(), `/g/${w.slug}`, foreign))).me).toBeNull();
    const at = w.cookie.length - 10;
    const tampered = `${w.cookie.slice(0, at)}${w.cookie[at] === 'A' ? 'B' : 'A'}${w.cookie.slice(at + 1)}`;
    expect((await viewOf(await page(setup(), `/g/${w.slug}`, tampered))).me).toBeNull();
    expect((await viewOf(await page(setup(), `/g/${w.slug}`, other.cookie))).me).toBeNull();
    const s = setup();
    expect((await viewOf(await page(s, `/g/${w.slug}`))).me).toBeNull();
    expect(s.batches[0]).toHaveLength(2);
  });

  it('/data carries no state and reads none', async () => {
    const w = await world();
    const set = (await viewOf(await page(setup(), `/g/${w.slug}`))).sets[0]!.id;
    const s = setup();
    const res = await page(s, `/g/${w.slug}/data?set=${set}`, w.cookie);
    expect(res.status).toBe(200);
    expect(await res.text()).not.toMatch(/"me"|Maria/);
    expect(s.batches[0]).toHaveLength(2);
  });

  it('a draft opened by a preview link → proofing read-only, no state', async () => {
    const w = await world();
    await run(unpublishStatement({ id: w.galleryId, now: NOW.toISOString() }), opts());
    const token = await signPreviewToken(keys.preview, { galleryId: w.galleryId, now: NOW });
    const view = await viewOf(await page(setup(), `/g/${w.slug}?preview=${encodeURIComponent(token)}`, w.cookie));
    expect(view.proofing?.readOnly).toBe(true);
    expect(view.me).toBeNull();
  });

  it('proofing off → no proofing and no state', async () => {
    const w = await world({ proofing: { enabled: false } });
    const view = await viewOf(await page(setup(), `/g/${w.slug}`, w.cookie));
    expect(view.proofing).toBeNull();
  });
});

describe('filenames in the cached tuple', () => {
  it('only with filenames on; turning them on misses the cache (content_version)', async () => {
    const w = await world();
    const s = setup();
    const before = await viewOf(await page(s, `/g/${w.slug}`));
    expect(before.page?.photos.every((p) => p.length === 6)).toBe(true);
    await run(statement('UPDATE galleries SET settings = json_patch(settings, ?) WHERE id = ?', [JSON.stringify({ proofing: { filenames: true } }), w.galleryId]), opts());
    await run(bumpContentStatement({ id: w.galleryId, now: NOW.toISOString() }), opts());
    const res = await page(s, `/g/${w.slug}`);
    expect(res.headers.get('x-gallery-cache')).toBe('miss');
    const after = await viewOf(res);
    expect(after.page?.photos.every((p) => p.length === 7 && typeof p[6] === 'string' && p[6].length > 0)).toBe(true);
  });
});

describe('downloads on the page (plan p09 D9.10)', () => {
  it('a sharing gallery: both sizes; a PIN is asked until this visitor holds a valid mk_', async () => {
    const w = await world();
    await run(statement("UPDATE galleries SET purpose = 'sharing' WHERE id = ?", [w.galleryId]), opts());
    await run(setDownloadPinStatement({ id: w.galleryId, sealed: 'sealed', now: NOW.toISOString() }), opts());
    const asked = await viewOf(await page(setup(), `/g/${w.slug}`, w.cookie));
    expect(asked.downloads).toEqual({ sizes: ['web', 'full'], pin: true, identify: 'name', turnstileSiteKey: '' });
    expect(JSON.stringify(asked)).not.toContain('sealed');

    const mk = `${downloadCookieName(w.galleryId)}=${await signDownloadCookie(keys.download, { galleryId: w.galleryId, visitorId: w.visitorId, pinVersion: 1, now: NOW })}`;
    expect((await viewOf(await page(setup(), `/g/${w.slug}`, `${w.cookie}; ${mk}`))).downloads?.pin).toBe(false);
    // Another visitor's mk_ opens nothing.
    const other = await makeVisitor(testDb.db, w.galleryId, { name: 'Eve' });
    const otherMk = `${downloadCookieName(w.galleryId)}=${await signDownloadCookie(keys.download, { galleryId: w.galleryId, visitorId: other.id, pinVersion: 1, now: NOW })}`;
    expect((await viewOf(await page(setup(), `/g/${w.slug}`, `${w.cookie}; ${otherMk}`))).downloads?.pin).toBe(true);
  });

  it('a selection gallery by default downloads nothing', async () => {
    const w = await world();
    expect((await viewOf(await page(setup(), `/g/${w.slug}`, w.cookie))).downloads).toBeNull();
  });
});
