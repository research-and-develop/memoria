import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewProofing } from '@/lib/edge/gallery/view';
import type { VisitorState } from '@/lib/proofing/state';
import { injectView, pageView, photo } from '@/lib/testing/galleryViews';

import { GalleryApp } from '../GalleryApp';
import { resetPreviewToken } from '../hooks';

/** Shared lists in the browser (plan p07 D7.17, T7.12b): *Share list* / *Stop sharing*, and the read-only page. */
const PROOFING: ViewProofing = { mode: 'favourites', included: null, notes: false, retouch: false, filenames: false, identify: 'name', readOnly: false, turnstileSiteKey: 'site' };
const [P1, P2] = [photo(1)[0], photo(2)[0]];
const ALBUM = 'aaaaaaaa-0000-4000-8000-000000000001';
const SLUG = 'maria-jonas-k2m4';
const LINK = `https://gallery.example.test/g/${SLUG}?list=AbCdEfGhIjKlMnOpQrStUv`;
const me = (shared: boolean): VisitorState => ({
  name: 'Maria',
  email: null,
  selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null },
  favourites: [P1],
  rejected: [],
  lists: [{ id: ALBUM, name: 'Album', shared, photos: [P2] }],
  retouch: {},
});

let removeView: (() => void) | null = null;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const shareCalls = () => fetchMock.mock.calls.filter(([url]) => url === `/api/g/${SLUG}/lists/${ALBUM}/share`).map(([, init]) => init?.method);
const writeText = vi.fn(async () => {});

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  fetchMock.mockImplementation(async (url, init) => {
    if (url === `/api/g/${SLUG}/lists/${ALBUM}/share`) {
      return init?.method === 'DELETE' ? Response.json({ data: { id: ALBUM, shared: false } }) : Response.json({ data: { id: ALBUM, shared: true, url: LINK } });
    }
    return Response.json({ error: 'Not found', errorCode: 'NOT_FOUND' }, { status: 404 });
  });
  resetPreviewToken();
});

afterEach(() => {
  removeView?.();
  removeView = null;
  fetchMock.mockReset();
  writeText.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openAlbum(shared: boolean) {
  window.history.replaceState(null, '', `/g/${SLUG}#selection`);
  removeView = injectView(pageView({ purpose: 'selection' }, { proofing: PROOFING, me: me(shared) }));
  render(<GalleryApp />);
  fireEvent.click(await screen.findByRole('tab', { name: /Album/ }));
  return screen.getByRole('tabpanel');
}

describe('Share list / Stop sharing', () => {
  it('Share list: the link made, copied and shown; then Stop sharing ends it', async () => {
    const panel = await openAlbum(false);
    expect(within(panel).getByText(/If the gallery has a password, it is still asked/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Share list' }));
    expect(await within(panel).findByText(/anyone with the link can see this list/)).toBeTruthy();
    expect((within(panel).getByLabelText('Link to this list') as HTMLInputElement).value).toBe(LINK);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(LINK));
    expect(within(panel).getByRole('button', { name: 'Link copied' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Stop sharing' }));
    expect(await within(panel).findByRole('button', { name: 'Share list' })).toBeTruthy();
    expect(shareCalls()).toEqual(['POST', 'DELETE']);
  });

  it('a list already shared (after a reload): Copy link asks for the same link again', async () => {
    const panel = await openAlbum(true);
    expect(within(panel).queryByLabelText('Link to this list')).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(LINK));
    expect(shareCalls()).toEqual(['POST']);
  });
});

describe('the shared list page (?list=)', () => {
  it('read-only: the list name, whose it is, its photos; no heart, no verdict, no download, no review', async () => {
    window.history.replaceState(null, '', `/g/${SLUG}?list=AbCdEfGhIjKlMnOpQrStUv`);
    removeView = injectView(
      pageView({ purpose: 'selection' }, { proofing: PROOFING, me: null, sharedList: { name: 'Print wall', sharedBy: 'Maria', photos: [photo(1), photo(2)] }, sets: [], page: null }),
    );
    render(<GalleryApp />);
    expect(screen.getByRole('heading', { level: 1, name: 'Print wall' })).toBeTruthy();
    expect(screen.getByText('Shared by Maria · 2 photos')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole('img', { name: /Photo \d of 2/ })).toHaveLength(2));
    expect(screen.queryByRole('button', { name: /^(Favourite|Approve|Reject|Download)/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Review/ })).toBeNull();
  });
});
