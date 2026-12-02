import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewDownloads, ViewProofing } from '@/lib/edge/gallery/view';
import type { VisitorState } from '@/lib/proofing/state';
import { injectView, pageView, photo } from '@/lib/testing/galleryViews';

import { GalleryApp } from '../GalleryApp';
import { resetPreviewToken } from '../hooks';
import { VisitorIdentityStore } from '../visitor/VisitorIdentityStore';
import { DownloadsProvider } from './context';
import { DownloadStore, type ZipRunner } from './store';
import { ZipButton } from './ZipButton';

/** Single downloads on the page (plan p09 T9.3): the buttons, identify reuse, the PIN dialog, saving. */
const DOWNLOADS: ViewDownloads = { sizes: ['web', 'full'], pin: false, identify: 'name', turnstileSiteKey: 'site' };
const P1 = photo(1)[0];
const FILE_URL = 'https://r2.example.test/memoria-originals/x?X-Amz-Signature=abc';
const ME: VisitorState = {
  name: 'Maria',
  email: null,
  selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null },
  favourites: [],
  rejected: [],
  lists: [],
  retouch: {},
};

let removeView: (() => void) | null = null;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const downloadBodies = () => fetchMock.mock.calls.filter(([url]) => url === '/g/maria-jonas-k2m4/download').map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
const saved: string[] = [];

function mount(over: { downloads?: Partial<ViewDownloads>; me?: VisitorState | null; proofing?: ViewProofing | null; purpose?: 'selection' | 'sharing' } = {}) {
  removeView = injectView(
    pageView({ purpose: over.purpose ?? 'sharing' }, { downloads: { ...DOWNLOADS, ...over.downloads }, proofing: over.proofing ?? null, me: over.me === undefined ? ME : over.me }),
  );
  render(<GalleryApp />);
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.stubGlobal('fetch', fetchMock);
  saved.length = 0;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (this.download) saved.push(this.download);
  });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  fetchMock.mockImplementation(async (url) => {
    if (url === '/g/maria-jonas-k2m4/download') return Response.json({ data: { files: [{ photoId: P1, setId: 's', name: 'IMG_0001.jpg', bytes: 3, url: FILE_URL }], next: null } });
    if (url === FILE_URL) return new Response(new Blob(['abc'], { type: 'image/jpeg' }));
    if (url === '/api/g/maria-jonas-k2m4/downloads/pin') return Response.json({ data: { ok: true } });
    return Response.json({ error: 'Not found', errorCode: 'NOT_FOUND' }, { status: 404 });
  });
  window.history.replaceState(null, '', '/g/maria-jonas-k2m4');
  resetPreviewToken();
});

afterEach(() => {
  removeView?.();
  removeView = null;
  fetchMock.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('single downloads on the page', () => {
  it('a sharing gallery: each tile has Download (no hearts); a click saves the original with its name', async () => {
    mount();
    expect(screen.queryByRole('button', { name: /^Favourite/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Download photo 1 of 5' }));
    await waitFor(() => expect(saved).toEqual(['IMG_0001.jpg']));
    expect(downloadBodies()).toEqual([expect.objectContaining({ kind: 'single', size: 'full', photoIds: [P1] })]);
    // The tile's click did not open the lightbox.
    expect(window.location.hash).toBe('');
  });

  it('the lightbox: Download with a size menu (Original, Web size)', async () => {
    window.history.replaceState(null, '', `/g/maria-jonas-k2m4#p=${P1}`);
    mount();
    const viewer = await screen.findByRole('dialog', { name: 'Photo viewer' });
    fireEvent.click(within(viewer).getByRole('button', { name: 'Download photo 1 of 5' }));
    const menu = within(viewer).getByRole('menu', { name: 'Size' });
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Original', 'Web size']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Web size' }));
    await waitFor(() => expect(downloadBodies()).toEqual([expect.objectContaining({ size: 'web' })]));
  });

  it('Escape with the size menu open closes the menu only, not the lightbox (Verification 2)', async () => {
    window.history.replaceState(null, '', `/g/maria-jonas-k2m4#p=${P1}`);
    mount();
    const viewer = await screen.findByRole('dialog', { name: 'Photo viewer' });
    fireEvent.click(within(viewer).getByRole('button', { name: 'Download photo 1 of 5' }));
    expect(within(viewer).getByRole('menu')).toBeTruthy();
    // The browser's close request: refused while the menu is open.
    const cancel = new Event('cancel', { cancelable: true });
    viewer.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    fireEvent.click(within(viewer).getByRole('button', { name: 'Download photo 1 of 5' }));
    // The key itself: taken first and cancelled.
    expect(fireEvent.keyDown(viewer, { key: 'Escape' })).toBe(false);
    expect(within(viewer).queryByRole('menu')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Photo viewer' })).toBeTruthy();
    // Closed: the lightbox's own Escape is untouched.
    const later = new Event('cancel', { cancelable: true });
    viewer.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
  });

  it('one size only: a plain Download, no menu', async () => {
    window.history.replaceState(null, '', `/g/maria-jonas-k2m4#p=${P1}`);
    mount({ downloads: { sizes: ['web'] } });
    const viewer = await screen.findByRole('dialog', { name: 'Photo viewer' });
    fireEvent.click(within(viewer).getByRole('button', { name: 'Download photo 1 of 5' }));
    expect(within(viewer).queryByRole('menu')).toBeNull();
    await waitFor(() => expect(downloadBodies()).toEqual([expect.objectContaining({ size: 'web' })]));
  });

  it('not identified yet: the identify dialog, worded for downloads; cancel asks nothing of the server', async () => {
    mount({ me: null });
    fireEvent.click(screen.getByRole('button', { name: 'Download photo 1 of 5' }));
    const dialog = await screen.findByRole('dialog', { name: 'Who is downloading?' });
    expect(within(dialog).getByText(/shown to Lumen Studio with what you download/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Who is downloading?' })).toBeNull());
    expect(downloadBodies()).toEqual([]);
  });

  it('a PIN gallery: the PIN dialog first (digits only), then the download', async () => {
    mount({ downloads: { pin: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Download photo 1 of 5' }));
    const dialog = await screen.findByRole('dialog', { name: 'Download PIN' });
    const input = within(dialog).getByLabelText('PIN') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '47a2b1' } });
    expect(input.value).toBe('4721');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(saved).toEqual(['IMG_0001.jpg']));
    const pinCall = fetchMock.mock.calls.find(([url]) => url === '/api/g/maria-jonas-k2m4/downloads/pin');
    expect(JSON.parse(String(pinCall?.[1]?.body))).toEqual({ pin: '4721' });
  });

  it('a wrong PIN keeps the dialog with the message', async () => {
    fetchMock.mockImplementation(async (url) =>
      url === '/api/g/maria-jonas-k2m4/downloads/pin'
        ? Response.json({ errorCode: 'PIN_WRONG', details: { message: 'That PIN is not right.' } }, { status: 400 })
        : Response.json({}, { status: 404 }),
    );
    mount({ downloads: { pin: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Download photo 1 of 5' }));
    const dialog = await screen.findByRole('dialog', { name: 'Download PIN' });
    fireEvent.change(within(dialog).getByLabelText('PIN'), { target: { value: '1111' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog).findByText('That PIN is not right.')).toBeTruthy();
  });

  it('a selection gallery with hearts and web-size downloads: both on a tile', () => {
    mount({
      purpose: 'selection',
      downloads: { sizes: ['web'] },
      proofing: { mode: 'favourites', included: null, notes: false, retouch: false, filenames: false, identify: 'name', readOnly: false, turnstileSiteKey: 'site' },
    });
    expect(screen.getByRole('button', { name: 'Download photo 1 of 5' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Favourite photo 1 of 5' })).toBeTruthy();
  });

  it('Download my favourites (T9.6), in the review: the heart just given is saved first, then the favourites ZIP is asked', async () => {
    window.history.replaceState(null, '', '/g/maria-jonas-k2m4#selection');
    const proofCalls: string[] = [];
    fetchMock.mockImplementation(async (url, init) => {
      proofCalls.push(String(url));
      if (url === '/g/maria-jonas-k2m4/proof') {
        const ops = (JSON.parse(String(init?.body)) as { ops: unknown[] }).ops;
        return Response.json({ data: { applied: ops.length, refused: [], counts: { favourites: 2, rejected: 0 } } });
      }
      if (url === '/g/maria-jonas-k2m4/download') return Response.json({ data: { files: [{ photoId: P1, setId: 's', name: 'IMG_0001.jpg', bytes: 3, url: FILE_URL }], next: null } });
      if (url === FILE_URL) return new Response(new Blob(['abc'], { type: 'image/jpeg' }));
      return Response.json({ error: 'Not found', errorCode: 'NOT_FOUND' }, { status: 404 });
    });
    mount({
      purpose: 'selection',
      downloads: { sizes: ['web'] },
      me: { ...ME, favourites: [P1] },
      proofing: { mode: 'favourites', included: null, notes: false, retouch: false, filenames: false, identify: 'name', readOnly: false, turnstileSiteKey: 'site' },
    });
    await screen.findByRole('button', { name: 'Download my favourites' });
    // A heart given a moment ago (queued, not yet saved): the ZIP must include it.
    window.location.hash = '';
    await waitFor(() => expect(screen.getByRole('button', { name: 'Favourite photo 2 of 5' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Favourite photo 2 of 5' }));
    window.location.hash = '#selection';
    fireEvent.click(await screen.findByRole('button', { name: 'Download my favourites' }));
    await waitFor(() => expect(saved).toEqual(['Maria & Jonas - Favourites.zip']));
    const order = proofCalls.filter((u) => u.startsWith('/g/'));
    expect(order.indexOf('/g/maria-jonas-k2m4/proof')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('/g/maria-jonas-k2m4/proof')).toBeLessThan(order.indexOf('/g/maria-jonas-k2m4/download'));
    expect(downloadBodies()).toEqual([expect.objectContaining({ kind: 'favourites', size: 'web' })]);
    expect(downloadBodies()[0]).not.toHaveProperty('photoIds');
  });

  it('no favourites yet: no Download my favourites', async () => {
    window.history.replaceState(null, '', '/g/maria-jonas-k2m4#selection');
    mount({
      purpose: 'selection',
      downloads: { sizes: ['web'] },
      proofing: { mode: 'favourites', included: null, notes: false, retouch: false, filenames: false, identify: 'name', readOnly: false, turnstileSiteKey: 'site' },
    });
    await screen.findByRole('heading', { name: 'Your selection' });
    expect(screen.queryByRole('button', { name: 'Download my favourites' })).toBeNull();
  });

  it('no downloads in the view: no Download anywhere', () => {
    removeView = injectView(pageView({}, { downloads: null }));
    render(<GalleryApp />);
    expect(screen.queryByRole('button', { name: /^Download/ })).toBeNull();
  });
});

describe('ZipButton', () => {
  function store() {
    const identity = new VisitorIdentityStore({ slug: 's', identify: 'name', turnstileSiteKey: '', me: { name: 'Maria', email: null } }, { fetch: fetchMock as unknown as typeof fetch, reload: () => {} });
    return new DownloadStore(
      { slug: 's', galleryTitle: 'T', sets: [], downloads: DOWNLOADS, identity },
      { fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, reload: () => {}, uuid: () => crypto.randomUUID(), save: () => {}, sharer: () => null },
    );
  }

  it('hidden until the ZIP panel registers its runner; then a click prepares at once', () => {
    const s = store();
    render(
      <DownloadsProvider value={s}>
        <ZipButton scope={{ kind: 'all' }} label="Download all" />
      </DownloadsProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Download all' })).toBeNull();
    const prepare = vi.fn(() => Promise.resolve(null));
    act(() => {
      s.registerZipRunner({ prepare, run: vi.fn(async () => ({ ok: true }) as const) } as unknown as ZipRunner);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Download all' }));
    expect(prepare).toHaveBeenCalledTimes(1);
  });
});
