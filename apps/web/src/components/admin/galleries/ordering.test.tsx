import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GallerySort } from '@/lib/galleries/gallerySettings';

import { GalleryManager } from './GalleryManager';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/galleries/g1' }));

type Reply = { status: number; body: unknown };
let routes: Record<string, Reply[]>;
let fetchMock: ReturnType<typeof vi.fn>;
const requests = (method: string, path: string) =>
  fetchMock.mock.calls.filter((c) => ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method && String(c[0]).startsWith(path)).map((c) => ({
    url: String(c[0]),
    body: (c[1] as RequestInit | undefined)?.body ? (JSON.parse(String((c[1] as RequestInit).body)) as Record<string, unknown>) : null,
  }));

const G = 'g1';
const SETS = [{ id: 's1', name: 'Photos', photoCount: 4 }];
const photo = (n: number, hidden = false) => ({ id: `p${n}`, filename: `IMG_${n}.jpg`, width: 3, height: 2, color: '#777777', hidden, status: 'ready', thumbUrl: `/t/${n}` });
const PHOTOS = [photo(1), photo(2), photo(3, true), photo(4)];
const UPLOAD = { processing: { display: { longEdge: 2048, quality: 82 }, thumb: { longEdge: 600, quality: 78 } }, watermark: null, imageUrl: null };
let sort: GallerySort = 'filename';

beforeEach(() => {
  routes = {};
  sort = 'filename';
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url.split('?')[0]}`;
    const queued = routes[key]?.shift();
    if (queued) return new Response(JSON.stringify(queued.body), { status: queued.status });
    if (key === `GET /api/admin/galleries/${G}/photos`) {
      const data = url.includes('hidden=1') ? PHOTOS.filter((p) => p.hidden) : PHOTOS;
      return new Response(JSON.stringify({ data, next: null }));
    }
    if (key === `GET /api/admin/galleries/${G}`) return new Response(JSON.stringify({ data: { cover_photo_id: null, settings: { sort, proofing: { enabled: null, mode: 'favourites', included: null, notes: true, retouch: true, filenames: false }, identify: 'name', downloads: { mode: null } }, has_download_pin: false, delivery: 'public', purpose: 'selection', sets: SETS, ...UPLOAD, unfinishedUploads: 0 } }));
    if (key === `POST /api/admin/galleries/${G}/photos/order`) return new Response(JSON.stringify({ data: { switched: sort !== 'custom' } }));
    return new Response(JSON.stringify({ data: {} }));
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const renderManager = () => render(<GalleryManager title="Maria & Jonas" initial={{ id: G, coverPhotoId: null, sort, delivery: 'public', sets: SETS, upload: UPLOAD, unfinishedUploads: 0, purpose: 'selection', proofing: { enabled: null, mode: 'favourites', included: '', filenames: false, notes: true, retouch: true }, identify: 'name', downloads: { mode: null, hasPin: false }, submittedSelections: 0 }} />);

describe('GalleryManager: order and filters (T5.13)', () => {
  it('the keyboard path: Later moves the selection one place; a first move switches to Custom and says so; the selection stays', async () => {
    const user = userEvent.setup();
    renderManager();
    await user.click(await screen.findByRole('checkbox', { name: 'Select IMG_1.jpg' }));
    const order = within(screen.getByRole('toolbar', { name: 'Selected photos' })).getByRole('group', { name: 'Order' });
    expect(within(order).getByRole('button', { name: 'Earlier' })).toBeDisabled();
    expect(within(order).getByRole('button', { name: 'To start' })).toBeDisabled();
    await user.click(within(order).getByRole('button', { name: 'Later' }));
    await waitFor(() => expect(requests('POST', `/api/admin/galleries/${G}/photos/order`)).toHaveLength(1));
    expect(requests('POST', `/api/admin/galleries/${G}/photos/order`)[0]!.body).toEqual({ setId: 's1', ids: ['p1'], after: 'p2', before: 'p3' });
    expect(await screen.findByRole('status')).toHaveTextContent('The order is now Custom. Settings → Order switches it back.');
    expect(screen.getByRole('checkbox', { name: 'Select IMG_1.jpg' })).toBeChecked();
  });

  it('To end sends the last loaded photo as the neighbour', async () => {
    const user = userEvent.setup();
    renderManager();
    await user.click(await screen.findByRole('checkbox', { name: 'Select IMG_2.jpg' }));
    await user.click(screen.getByRole('button', { name: 'To end' }));
    await waitFor(() => expect(requests('POST', `/api/admin/galleries/${G}/photos/order`)[0]?.body).toEqual({ setId: 's1', ids: ['p2'], after: 'p4', before: null }));
  });

  it('Hidden lists only the hidden photos; ordering is off under the filter', async () => {
    const user = userEvent.setup();
    renderManager();
    await screen.findByRole('checkbox', { name: 'Select IMG_1.jpg' });
    expect(screen.getByText(/Drag photos to reorder them/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Hidden' }));
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Select IMG_1.jpg' })).toBeNull());
    expect(requests('GET', `/api/admin/galleries/${G}/photos`).at(-1)!.url).toContain('hidden=1');
    await user.click(screen.getByRole('checkbox', { name: 'Select IMG_3.jpg' }));
    expect(within(screen.getByRole('toolbar', { name: 'Selected photos' })).queryByRole('group', { name: 'Order' })).toBeNull();
    expect(screen.queryByText(/Drag photos to reorder them/)).toBeNull();
  });

  it('leaving Custom asks first; Cancel keeps it', async () => {
    sort = 'custom';
    const user = userEvent.setup();
    renderManager();
    await user.click(screen.getByRole('tab', { name: 'Settings' }));
    await user.click(screen.getByRole('radio', { name: 'Filename' }));
    const dialog = await screen.findByRole('dialog', { name: 'Replace your custom order?' });
    expect(dialog).toHaveTextContent('Every set is re-sorted by filename. Your custom order cannot be brought back.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(requests('PATCH', `/api/admin/galleries/${G}`)).toHaveLength(0);
    await user.click(screen.getByRole('radio', { name: 'Capture time' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Replace your custom order?' })).getByRole('button', { name: 'Re-sort' }));
    await waitFor(() => expect(requests('PATCH', `/api/admin/galleries/${G}`)[0]?.body).toEqual({ sort: 'taken' }));
  });

  it('a mouse drag moves the photo to the gap it is let go over; the click that ends it selects nothing', async () => {
    sort = 'custom';
    renderManager();
    await screen.findByRole('checkbox', { name: 'Select IMG_1.jpg' });
    const tiles = Array.from(document.querySelectorAll<HTMLElement>('[data-photo-id]'));
    // jsdom has no layout: each tile is 100 px wide in a row, and elementFromPoint finds it by x.
    tiles.forEach((tile, i) => {
      tile.getBoundingClientRect = () => ({ left: i * 100, right: i * 100 + 100, top: 0, bottom: 100, width: 100, height: 100, x: i * 100, y: 0, toJSON: () => ({}) });
    });
    document.elementFromPoint = (x: number) => tiles[Math.min(tiles.length - 1, Math.floor(x / 100))] ?? null;
    // jsdom has no PointerEvent: a MouseEvent carrying the pointer's id and type.
    const pointer = (type: string, clientX: number, clientY: number, pointerId = 1) => Object.assign(new MouseEvent(type, { clientX, clientY }), { pointerId, pointerType: 'mouse' });
    fireEvent.pointerDown(tiles[0]!.querySelector('img')!, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 10, clientY: 10 });
    act(() => {
      window.dispatchEvent(pointer('pointermove', 30, 10));
    });
    // Over the right half of IMG_3: the gap after it.
    act(() => {
      window.dispatchEvent(pointer('pointermove', 280, 10));
    });
    expect(screen.getByText('1 photo')).toBeInTheDocument();
    // Another pointer (a second finger, or the browser's synthetic moves) does not move the drag.
    act(() => {
      window.dispatchEvent(pointer('pointermove', 30, 10, 2));
    });
    act(() => {
      window.dispatchEvent(pointer('pointerup', 280, 10));
    });
    fireEvent.click(tiles[2]!.querySelector('label')!);
    await waitFor(() => expect(requests('POST', `/api/admin/galleries/${G}/photos/order`)[0]?.body).toEqual({ setId: 's1', ids: ['p1'], after: 'p3', before: 'p4' }));
    expect(screen.queryByRole('toolbar')).toBeNull();
  });
});
