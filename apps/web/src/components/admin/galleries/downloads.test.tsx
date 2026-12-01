import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BRANDING_DEFAULTS } from '@/lib/settings/parseBrandingInput';
import { GALLERY_DEFAULTS, type GalleryDefaults } from '@/lib/settings/parseGalleryDefaultsInput';

import { DownloadsSettingsCard } from './DownloadsSettingsCard';
import { downloadCount, downloadWhat, DownloadsTab } from './DownloadsTab';
import { IdentifySettingsCard } from './IdentifySettingsCard';
import { NewGalleryForm } from './NewGalleryForm';
import { PhotoGrid } from './PhotoGrid';
import { SharingPanel } from './SharingPanel';

/** The studio's download settings (plan p09 D9.11): New gallery, the manager's cards, the sharing panel. */
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/galleries/g1' }));
vi.mock('@/app/galleryFonts', () => ({ GALLERY_FONT_CLASSES: '' }));

type Reply = { status: number; body: unknown };
let routes: Record<string, Reply[]>;
let fetchMock: ReturnType<typeof vi.fn>;
const callsTo = (method: string, path: string) => fetchMock.mock.calls.filter((c) => ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method && String(c[0]) === path);
const bodyOf = (method: string, path: string) => JSON.parse(String((callsTo(method, path).at(-1)![1] as RequestInit).body)) as Record<string, unknown>;

beforeEach(() => {
  routes = {};
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const queued = routes[`${init?.method ?? 'GET'} ${url}`]?.shift();
    return queued ? new Response(JSON.stringify(queued.body), { status: queued.status }) : new Response(JSON.stringify({ data: {} }));
  });
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

const G = 'g1';
const PIN_URL = `/api/admin/galleries/${G}/download-pin`;
const card = (name: string) => screen.getByRole('region', { name });
const options = (region: HTMLElement) => within(region).getAllByRole('radio').map((r) => r.textContent);

describe('DownloadsSettingsCard', () => {
  const mount = (over: Partial<Parameters<typeof DownloadsSettingsCard>[0]> = {}) => {
    const onChanged = vi.fn();
    render(<DownloadsSettingsCard galleryId={G} purpose="selection" saved={null} hasPin={false} onChanged={onChanged} {...over} />);
    return onChanged;
  };

  it.each([
    ['selection', ['Off', 'Web size', 'After delivery'], 'Off for selection galleries unless you change it.'],
    ['sharing', ['Off', 'Web size', 'Full resolution'], 'Full resolution for sharing galleries unless you change it.'],
  ] as const)('a %s gallery offers its own three modes, by purpose until one is picked', (purpose, labels, caption) => {
    mount({ purpose });
    expect(options(card('Downloads'))).toEqual(labels);
    expect(screen.getByText(new RegExp(caption.replace('.', '\\.')))).toBeInTheDocument();
  });

  it('Save is off until a mode is picked; it PATCHes { downloads: { mode } } and reloads', async () => {
    const onChanged = mount();
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: 'Web size' }));
    expect(screen.getByText('The watermarked previews, at the size your client sees them.')).toBeInTheDocument();
    await userEvent.click(save);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(bodyOf('PATCH', `/api/admin/galleries/${G}`)).toEqual({ downloads: { mode: 'web' } });
  });

  it('no PIN controls while downloads are off and no PIN is set', () => {
    mount({ purpose: 'selection', saved: null });
    expect(screen.queryByRole('switch', { name: /PIN/ })).toBeNull();
  });

  it('the switch starts a generated 4-digit PIN; Save PUTs it', async () => {
    routes[`PUT ${PIN_URL}`] = [{ status: 200, body: { data: { pin: '1234', version: 1 } } }];
    const onChanged = mount({ purpose: 'sharing' });
    await userEvent.click(screen.getByRole('switch', { name: 'Protect downloads with a 4-digit PIN' }));
    const field = screen.getByLabelText('Download PIN');
    expect((field as HTMLInputElement).value).toMatch(/^\d{4}$/);
    await userEvent.clear(field);
    await userEvent.type(field, '12a34');
    expect(field).toHaveValue('1234');
    await userEvent.click(screen.getByRole('button', { name: 'Save PIN' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(bodyOf('PUT', PIN_URL)).toEqual({ pin: '1234' });
  });

  it('three digits are refused before any request', async () => {
    mount({ purpose: 'sharing' });
    await userEvent.click(screen.getByRole('switch', { name: 'Protect downloads with a 4-digit PIN' }));
    await userEvent.clear(screen.getByLabelText('Download PIN'));
    await userEvent.type(screen.getByLabelText('Download PIN'), '123');
    await userEvent.click(screen.getByRole('button', { name: 'Save PIN' }));
    expect(screen.getByText('Enter four digits, or press Generate.')).toBeInTheDocument();
    expect(callsTo('PUT', PIN_URL)).toHaveLength(0);
  });

  it('a saved PIN is shown, changed with a new one, or removed', async () => {
    routes[`GET ${PIN_URL}`] = [{ status: 200, body: { data: { pin: '4721' } } }];
    routes[`DELETE ${PIN_URL}`] = [{ status: 200, body: { data: { pin: null, version: 3 } } }];
    const onChanged = mount({ purpose: 'sharing', hasPin: true });
    expect(await screen.findByText('4721')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect((screen.getByLabelText('New PIN') as HTMLInputElement).value).toMatch(/^\d{4}$/);
    expect(screen.getByText('Visitors who used the old PIN are asked again.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove the PIN' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(callsTo('DELETE', PIN_URL)).toHaveLength(1);
  });

  it('a PIN set while downloads are off can still be removed', async () => {
    routes[`GET ${PIN_URL}`] = [{ status: 200, body: { data: { pin: '4721' } } }];
    mount({ purpose: 'selection', saved: 'off', hasPin: true });
    expect(await screen.findByRole('button', { name: 'Remove the PIN' })).toBeInTheDocument();
  });
});

describe('IdentifySettingsCard', () => {
  it('PATCHes { identify } alone', async () => {
    const onChanged = vi.fn();
    render(<IdentifySettingsCard galleryId={G} saved="name" onChanged={onChanged} />);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: /Their email/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(bodyOf('PATCH', `/api/admin/galleries/${G}`)).toEqual({ identify: 'email' });
  });
});

describe('New gallery: downloads', () => {
  const renderForm = (defaults: GalleryDefaults = GALLERY_DEFAULTS) =>
    render(<NewGalleryForm defaults={defaults} branding={BRANDING_DEFAULTS} watermark={{ kind: 'text', label: 'W' }} presets={[]} />);
  const create = async () => {
    routes['POST /api/admin/galleries'] = [{ status: 201, body: { data: { id: 'new', slug: 's' } } }];
    await userEvent.type(screen.getByLabelText('Gallery name'), 'Shoot');
    await userEvent.click(screen.getByRole('button', { name: /Create/ }));
  };
  const createBody = () => bodyOf('POST', '/api/admin/galleries');

  it('the options follow the purpose; untouched, the studio default is sent as null (by purpose)', async () => {
    renderForm({ ...GALLERY_DEFAULTS, downloads: { selection: 'web', sharing: 'full' } });
    expect(options(card('Downloads'))).toEqual(['Off', 'Web size', 'After delivery']);
    expect(within(card('Downloads')).getByRole('radio', { name: 'Web size' })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByRole('radio', { name: /^Sharing/ }));
    expect(options(card('Downloads'))).toEqual(['Off', 'Web size', 'Full resolution']);
    await create();
    expect(createBody()).toMatchObject({ purpose: 'sharing', downloads: { mode: null }, downloadPin: null, identify: 'name' });
  });

  it('a pick the new purpose does not offer goes back to the default', async () => {
    renderForm();
    await userEvent.click(screen.getByRole('radio', { name: 'After delivery' }));
    await userEvent.click(screen.getByRole('radio', { name: /^Sharing/ }));
    expect(within(card('Downloads')).getByRole('radio', { name: 'Full resolution' })).toHaveAttribute('aria-checked', 'true');
    await create();
    expect(createBody()).toMatchObject({ downloads: { mode: null } });
  });

  it('the PIN switch generates four digits and sends them; three digits stop the create', async () => {
    renderForm();
    await userEvent.click(screen.getByRole('radio', { name: /^Sharing/ }));
    await userEvent.click(screen.getByRole('switch', { name: 'Protect downloads with a 4-digit PIN' }));
    const field = screen.getByLabelText('Download PIN');
    expect((field as HTMLInputElement).value).toMatch(/^\d{4}$/);
    await userEvent.clear(field);
    await userEvent.type(field, '047');
    await create();
    expect(screen.getByText('Enter four digits, or press Generate.')).toBeInTheDocument();
    expect(callsTo('POST', '/api/admin/galleries')).toHaveLength(0);
    await userEvent.type(field, '2');
    await userEvent.click(screen.getByRole('button', { name: /Create/ }));
    await waitFor(() => expect(callsTo('POST', '/api/admin/galleries')).toHaveLength(1));
    expect(createBody()).toMatchObject({ downloadPin: '0472' });
  });

  it('the PIN is never kept in the draft', async () => {
    renderForm();
    await userEvent.click(screen.getByRole('radio', { name: /^Sharing/ }));
    await userEvent.click(screen.getByRole('switch', { name: 'Protect downloads with a 4-digit PIN' }));
    const pin = (screen.getByLabelText('Download PIN') as HTMLInputElement).value;
    await waitFor(() => expect(localStorage.length).toBe(1));
    const stored = localStorage.getItem(localStorage.key(0)!)!;
    expect(stored).toContain('"downloadPinOn":true');
    expect(stored).not.toContain(pin);
  });

  it('Visitors is asked while proofing or downloads are on, and hidden when both are off', async () => {
    renderForm();
    expect(card('Visitors')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Let your client choose favourites' }));
    expect(screen.queryByRole('region', { name: 'Visitors' })).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Web size' }));
    expect(card('Visitors')).toBeInTheDocument();
  });
});

describe('the sharing panel', () => {
  const BASE = { id: G, slug: 'maria-jonas-abcdefghjk', published: true, access: 'link' as const, clientName: null, clientEmail: null, unfinished: 0 };

  it('shows the download PIN under the link', async () => {
    routes[`GET ${PIN_URL}`] = [{ status: 200, body: { data: { pin: '4721' } } }];
    render(<SharingPanel gallery={{ ...BASE, hasDownloadPin: true }} siteUrl="https://photos.example.com" open onClose={() => {}} />);
    expect(await screen.findByText('4721')).toBeInTheDocument();
    expect(screen.getByText('Download PIN:')).toBeInTheDocument();
  });

  it('asks nothing without a PIN', () => {
    render(<SharingPanel gallery={BASE} siteUrl="https://photos.example.com" open onClose={() => {}} />);
    expect(callsTo('GET', PIN_URL)).toHaveLength(0);
  });
});

describe('the Downloads tab (commit 2)', () => {
  const URL = `/api/admin/galleries/${G}/downloads`;
  const ev = (n: number, over: Record<string, unknown> = {}) => ({
    id: `e${n}`,
    visitor: 'Maria',
    email: 'maria@example.com',
    kind: 'all',
    size: 'full',
    setName: null,
    photos: 812,
    bytes: 3 * 1024 ** 3,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:05:00.000Z',
    ...over,
  });

  it.each([
    [{ kind: 'single', setName: null }, 'One photo'],
    [{ kind: 'set', setName: 'Ceremony' }, 'Set: Ceremony'],
    [{ kind: 'set', setName: null }, 'A set since deleted'],
    [{ kind: 'all', setName: null }, 'All photos'],
    [{ kind: 'favourites', setName: null }, 'Their favourites'],
  ] as const)('downloadWhat(%j) = %s', (event, text) => expect(downloadWhat(event)).toBe(text));

  it.each([
    [{ photos: 1, bytes: 0 }, '1 photo'],
    [{ photos: 40, bytes: 0 }, '40 photos'],
    [{ photos: 812, bytes: 3 * 1024 ** 3 }, '812 photos · 3.0 GB'],
  ])('downloadCount(%j) = %s', (event, text) => expect(downloadCount(event)).toBe(text));

  it('says Loading… until the first page, then that nothing was downloaded yet', async () => {
    routes[`GET ${URL}`] = [{ status: 200, body: { data: [], next: null } }];
    render(<DownloadsTab galleryId={G} version={0} />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByText('No downloads yet')).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('a table (desktop) and a list (phone) of the same rows; Load more appends the next page', async () => {
    routes[`GET ${URL}`] = [{ status: 200, body: { data: [ev(1), ev(2, { visitor: 'Guest 1', email: null, kind: 'single', size: 'web', photos: 1, bytes: 0 })], next: 'c1' } }];
    routes[`GET ${URL}?cursor=c1`] = [{ status: 200, body: { data: [ev(3, { visitor: 'Jonas', email: null })], next: null } }];
    render(<DownloadsTab galleryId={G} version={0} />);
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Who', 'What', 'Size', 'Photos', 'When']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('maria@example.com')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('812 photos · 3.0 GB')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Web size')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(4));
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });
});

describe('the grid’s download badge', () => {
  it('shows single downloads with words for a screen reader; none shows nothing', async () => {
    const photo = (id: string, downloads: number) => ({ id, filename: `${id}.jpg`, width: 3, height: 2, color: '#888888', hidden: false, status: 'ready', thumbUrl: null, hearts: 0, notes: 'none', downloads });
    routes[`GET /api/admin/galleries/${G}/photos?set_id=s1`] = [{ status: 200, body: { data: [photo('a', 3), photo('b', 0)], next: null } }];
    render(<PhotoGrid galleryId={G} setId="s1" coverId={null} version={0} selected={new Set()} onSelectedChange={() => {}} />);
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2));
    const items = screen.getAllByRole('listitem');
    expect(items[0]!.textContent).toContain('3 downloads');
    expect(items[1]!.textContent).not.toContain('download');
  });
});
