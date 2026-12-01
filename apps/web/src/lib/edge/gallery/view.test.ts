import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PublicGalleryRow } from '../../db/queries/galleries/public';
import { PUBLIC_PHOTO_PAGE, type PublicPhotoRow } from '../../db/queries/photos/public';
import { decodeCursor } from '../../galleries/sortKey';
import { parseGallerySettings } from '../../galleries/gallerySettings';
import { galleryGateView, galleryPageView, showsFilenames, viewDownloads, viewPage, viewProofing, viewSets, viewStudio } from './view';

const ID = '9a11e700-0000-4000-8000-000000000001';
const SET = '5e700000-0000-4000-8000-000000000001';
const COLOR = `#${(0x7a6b5c).toString(16)}`;

function galleryRow(over: Partial<PublicGalleryRow> = {}): PublicGalleryRow {
  return {
    id: ID,
    slug: 'maria-jonas-k7x2qpm4rt',
    title: 'Maria & Jonas',
    shoot_date: '2026-10-03',
    purpose: 'selection',
    status: 'published',
    access: 'link',
    password_version: 1,
    delivery: 'public',
    settings: { theme: 'dark', accent: 'pine', font: 'modern', grid: 'justified', sort: 'taken', welcome: 'Hello' },
    content_version: 4,
    download_pin_version: 0,
    has_download_pin: false,
    cover: { id: 'c', w: 1600, h: 1067, color: COLOR, rev: 'abcd2345', ext: 'webp' },
    ...over,
  };
}

const photo = (n: number, over: Partial<PublicPhotoRow> = {}): PublicPhotoRow => ({
  id: `p${n}`,
  w: 1600,
  h: 1067,
  color: COLOR,
  rev: 'abcd2345',
  ext: 'webp',
  sort_key: `k${String(n).padStart(4, '0')}`,
  ...over,
});

const deepKeys = (value: unknown): string[] =>
  value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [k, ...deepKeys(v)]) : [];

afterEach(() => vi.restoreAllMocks());

describe('galleryPageView', () => {
  it('carries the gallery, its look and the page; nothing a client must not see', () => {
    const studio = viewStudio({ name: 'North Light', siteUrl: 'https://north.example' }, 'Memoria');
    const view = galleryPageView({
      gallery: galleryRow(),
      studio,
      mediaBaseUrl: 'https://media.example.test',
      sets: viewSets([{ id: SET, name: 'Ceremony', photo_count: 2 }]),
      page: viewPage(SET, [photo(1), photo(2)]),
    });
    expect(view).toEqual({
      v: 1,
      kind: 'gallery',
      gallery: {
        id: ID,
        slug: 'maria-jonas-k7x2qpm4rt',
        title: 'Maria & Jonas',
        date: '2026-10-03',
        purpose: 'selection',
        welcome: 'Hello',
        cover: { id: 'c', w: 1600, h: 1067, color: COLOR, rev: 'abcd2345', ext: 'webp' },
        theme: 'dark',
        accent: 'pine',
        font: 'modern',
        grid: 'justified',
        sort: 'taken',
        protect: true,
        delivery: 'public',
      },
      studio: { name: 'North Light', website: 'https://north.example', locale: 'en-GB', timeZone: 'UTC', logo: { light: null, dark: null } },
      media: 'https://media.example.test',
      sets: [{ id: SET, name: 'Ceremony', count: 2 }],
      page: { setId: SET, photos: [['p1', 1600, 1067, COLOR, 'abcd2345', 'webp'], ['p2', 1600, 1067, COLOR, 'abcd2345', 'webp']], next: null },
      // No keys given: proofing hidden (no mp_ can be minted or checked), and no visitor.
      proofing: null,
      downloads: null,
      me: null,
    });
    const keys = deepKeys(view);
    for (const banned of ['password_sealed', 'password', 'client_name', 'client_email', 'filename', 'status', 'access']) expect(keys).not.toContain(banned);
    expect(JSON.stringify(view)).not.toContain('original');
  });

  it('protects selection galleries only (the right-click deterrent)', () => {
    const view = (purpose: 'selection' | 'sharing') => galleryPageView({ gallery: galleryRow({ purpose }), studio: viewStudio(null, 'M'), mediaBaseUrl: null, sets: [], page: null });
    expect(view('selection').gallery.protect).toBe(true);
    expect(view('sharing').gallery.protect).toBe(false);
  });

  it('reads invalid or unknown settings as their defaults, and logs the invalid ones', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const view = galleryPageView({
      gallery: galleryRow({ settings: { theme: 'neon', accent: 'no-such-swatch', font: 'Bad Font!', grid: 3 } }),
      studio: viewStudio(null, 'M'),
      mediaBaseUrl: null,
      sets: [],
      page: null,
    });
    expect(view.gallery).toMatchObject({ theme: 'auto', accent: 'pine', font: 'classic', grid: 'masonry', sort: 'filename', welcome: '' });
    expect(JSON.stringify(warn.mock.calls)).toContain('gallery_settings_invalid');
  });

  it('drops a cover with a bad rev or extension', () => {
    const bad = galleryPageView({
      gallery: galleryRow({ cover: { id: 'c', w: 1, h: 1, color: COLOR, rev: 'BAD', ext: 'webp' } }),
      studio: viewStudio(null, 'M'),
      mediaBaseUrl: null,
      sets: [],
      page: null,
    });
    expect(bad.gallery.cover).toBeNull();
  });
});

describe('galleryGateView', () => {
  it('has the title, look and studio only: no photos, no cover, no id', () => {
    const view = galleryGateView({ gallery: galleryRow({ access: 'password' }), studio: viewStudio(null, 'Memoria'), turnstileSiteKey: 'site' });
    expect(view).toEqual({
      v: 1,
      kind: 'gate',
      gallery: { slug: 'maria-jonas-k7x2qpm4rt', title: 'Maria & Jonas', theme: 'dark', accent: 'pine', font: 'modern' },
      studio: { name: 'Memoria', website: null, locale: 'en-GB', timeZone: 'UTC', logo: { light: null, dark: null } },
      turnstileSiteKey: 'site',
    });
    expect(deepKeys(view)).not.toEqual(expect.arrayContaining(['cover']));
  });
});

describe('viewPage', () => {
  it('drops (and logs) a row with a bad rev or extension, keeping the order', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const page = viewPage(SET, [photo(1), photo(2, { rev: 'abc' }), photo(3, { ext: 'png' as never }), photo(4)]);
    expect(page.photos.map((p) => p[0])).toEqual(['p1', 'p4']);
    expect(JSON.stringify(warn.mock.calls)).toContain('gallery_photo_invalid');
  });

  it('a full page plus one row → the next cursor is the last returned sort_key', () => {
    const rows = Array.from({ length: PUBLIC_PHOTO_PAGE + 1 }, (_, i) => photo(i));
    const page = viewPage(SET, rows);
    expect(page.photos).toHaveLength(PUBLIC_PHOTO_PAGE);
    expect(decodeCursor(page.next ?? '')).toBe(rows[PUBLIC_PHOTO_PAGE - 1]?.sort_key);
    expect(viewPage(SET, rows.slice(0, PUBLIC_PHOTO_PAGE)).next).toBeNull();
  });
});

describe('viewStudio', () => {
  it.each([
    ['a studio row', { name: 'North Light', siteUrl: 'https://north.example' }, { name: 'North Light', website: 'https://north.example' }],
    ['no row', null, { name: 'Memoria', website: null }],
    ['an invalid row', { name: '' }, { name: 'Memoria', website: null }],
    ['no website', { name: 'North Light', siteUrl: null }, { name: 'North Light', website: null }],
    ['no row: en-GB in UTC', null, { locale: 'en-GB', timeZone: 'UTC' }],
    ['a row saved before T4.11: en-GB in UTC', { name: 'North Light', siteUrl: null }, { locale: 'en-GB', timeZone: 'UTC' }],
    ['the studio locale and time zone (T4.11)', { name: 'N', siteUrl: null, locale: 'bg-BG', timeZone: 'Europe/Sofia' }, { name: 'N', locale: 'bg-BG', timeZone: 'Europe/Sofia' }],
    ['a locale or zone no longer known reads as the default, the rest stays', { name: 'N', siteUrl: null, locale: 'xx-XX', timeZone: 'Mars/Olympus' }, { name: 'N', locale: 'en-GB', timeZone: 'UTC' }],
  ])('%s', (_label, value, expected) => {
    expect(viewStudio(value, 'Memoria')).toMatchObject(expected);
  });
  const KEY = 'branding/logos/0b6f4a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.png';
  const LOGO = { key: KEY, width: 600, height: 200, contentType: 'image/png' };
  it.each([
    ['no branding row', null, 'https://m.example', { light: null, dark: null }],
    ['a light logo alone is used on both', { logo: { light: LOGO } }, 'https://m.example', { light: `https://m.example/${KEY}`, dark: `https://m.example/${KEY}` }],
    ['no media domain: no logo (never a broken image)', { logo: { light: LOGO } }, null, { light: null, dark: null }],
    ['a stored logo of another shape reads as none', { logo: { light: { ...LOGO, key: '../x.png' } } }, 'https://m.example', { light: null, dark: null }],
  ])('the logo: %s', (_label, branding, mediaBaseUrl, logo) => {
    expect(viewStudio({ name: 'N', siteUrl: null }, 'Memoria', { branding, mediaBaseUrl }).logo).toEqual(logo);
  });
});

describe('downloads on the page (plan p09 D9.10)', () => {
  const settings = (downloads: Record<string, unknown>, identify?: string) => parseGallerySettings({ downloads, ...(identify ? { identify } : {}) }).value;
  const gallery = (over: Partial<{ purpose: 'selection' | 'sharing'; status: 'draft' | 'published'; has_download_pin: boolean }> = {}) => ({
    purpose: 'sharing' as const,
    status: 'published' as const,
    has_download_pin: false,
    ...over,
  });

  it.each([
    ['a sharing gallery by default: both sizes', settings({}), gallery(), ['web', 'full']],
    ['a selection gallery by default: none', settings({}), gallery({ purpose: 'selection' }), null],
    ['a selection gallery in Full resolution: web only (never an original)', settings({ mode: 'full' }), gallery({ purpose: 'selection' }), ['web']],
    ['After delivery, still a selection gallery: none', settings({ mode: 'after' }), gallery({ purpose: 'selection' }), null],
    ['a draft: none', settings({}), gallery({ status: 'draft' }), null],
  ] as const)('%s', (_label, s, g, sizes) => {
    const view = viewDownloads({ settings: s, gallery: g, hasKeys: true });
    expect(view?.sizes ?? null).toEqual(sizes);
  });

  it('says whether a PIN is asked and what identify asks, never the PIN; nothing without the keys', () => {
    expect(viewDownloads({ settings: settings({}, 'email'), gallery: gallery({ has_download_pin: true }), hasKeys: true, turnstileSiteKey: 'k' })).toEqual({
      sizes: ['web', 'full'],
      pin: true,
      identify: 'email',
      turnstileSiteKey: 'k',
    });
    expect(viewDownloads({ settings: settings({}), gallery: gallery(), hasKeys: false })).toBeNull();
    // This visitor's mk_ is valid: no PIN is asked again.
    expect(viewDownloads({ settings: settings({}), gallery: gallery({ has_download_pin: true }), hasKeys: true, pinOk: true })?.pin).toBe(false);
  });
});

describe('proofing on the page (plan p07 D7.2, D7.8, D7.23)', () => {
  const settings = (proofing: Record<string, unknown>, identify?: string) => parseGallerySettings({ proofing, ...(identify ? { identify } : {}) }).value;

  it.each([
    ['a selection gallery by default', 'selection', {}, true],
    ['a sharing gallery by default: off', 'sharing', {}, false],
    ['a sharing gallery turned on', 'sharing', { enabled: true }, true],
    ['a selection gallery turned off', 'selection', { enabled: false }, false],
  ] as const)('%s', (_label, purpose, proofing, on) => {
    const view = viewProofing({ settings: settings(proofing), purpose, status: 'published', hasKeys: true });
    expect(view !== null).toBe(on);
  });

  it('carries the settings and what is asked; read-only on a draft (a preview link)', () => {
    const s = settings({ mode: 'approval', included: 50, notes: false, retouch: true, filenames: true }, 'either');
    expect(viewProofing({ settings: s, purpose: 'selection', status: 'published', hasKeys: true })).toEqual({
      mode: 'approval',
      included: 50,
      notes: false,
      retouch: true,
      filenames: true,
      identify: 'either',
      readOnly: false,
      turnstileSiteKey: '',
    });
    expect(viewProofing({ settings: s, purpose: 'selection', status: 'draft', hasKeys: true })?.readOnly).toBe(true);
  });

  it('without the gallery keys proofing is hidden', () => {
    expect(viewProofing({ settings: settings({}), purpose: 'selection', status: 'published', hasKeys: false })).toBeNull();
  });

  it('filenames only with proofing on and filenames set; the tuple gains a 7th element only when the row holds one', () => {
    expect(showsFilenames(settings({ filenames: true }), 'selection')).toBe(true);
    expect(showsFilenames(settings({ filenames: true }), 'sharing')).toBe(false);
    expect(showsFilenames(settings({ filenames: false }), 'selection')).toBe(false);
    const page = viewPage(SET, [photo(1, { filename: 'DSC_0478.jpg' }), photo(2, { filename: null }), photo(3)]);
    expect(page.photos.map((p) => p.length)).toEqual([7, 6, 6]);
    expect(page.photos[0]![6]).toBe('DSC_0478.jpg');
  });

  it('me rides on the view as given', () => {
    const me = { name: 'Maria', email: null, selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null }, favourites: ['p1'], rejected: [], lists: [], retouch: {} };
    const view = galleryPageView({ gallery: galleryRow(), studio: viewStudio(null, 'M'), mediaBaseUrl: null, sets: [], page: null, hasKeys: true, me });
    expect(view.me).toEqual(me);
    expect(view.proofing).toMatchObject({ mode: 'favourites', identify: 'name', readOnly: false });
  });
});
