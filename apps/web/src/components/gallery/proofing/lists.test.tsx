import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewProofing } from '@/lib/edge/gallery/view';
import type { VisitorState } from '@/lib/proofing/state';
import { injectView, pageView, photo } from '@/lib/testing/galleryViews';

import { GalleryApp } from '../GalleryApp';
import { resetPreviewToken } from '../hooks';
import { photoPanelLabel } from './PhotoPanel';

/** Named lists on the page (plan p07 T7.11, D7.17): *Add to list* in the lightbox, the lists' tabs in the review. */
const PROOFING: ViewProofing = { mode: 'favourites', included: 50, notes: false, retouch: false, filenames: false, identify: 'name', readOnly: false, turnstileSiteKey: 'site' };
const [P1, P2] = [photo(1)[0], photo(2)[0]];
const ME: VisitorState = {
  name: 'Maria',
  email: null,
  selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null },
  favourites: [P1],
  rejected: [],
  lists: [
    { id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Album', shared: false, photos: [P2] },
    { id: 'aaaaaaaa-0000-4000-8000-000000000002', name: 'Grandma', shared: false, photos: [] },
  ],
  retouch: {},
};
const [ALBUM, GRANDMA] = [ME.lists[0]!.id, ME.lists[1]!.id];
const SLUG = 'maria-jonas-k2m4';

let removeView: (() => void) | null = null;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const proofOps = () => fetchMock.mock.calls.filter(([url]) => url === `/g/${SLUG}/proof`).flatMap(([, init]) => (JSON.parse(String(init?.body)) as { ops: unknown[] }).ops);
const listCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith(`/api/g/${SLUG}/lists`)).map(([url, init]) => [String(url), init?.method, init?.body ? JSON.parse(String(init.body)) : null]);

function mount(me: VisitorState = ME, proofing: Partial<ViewProofing> = {}) {
  removeView = injectView(pageView({ purpose: 'selection' }, { proofing: { ...PROOFING, ...proofing }, me }));
  render(<GalleryApp />);
}
const flush = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async (url, init) => {
    if (url === `/g/${SLUG}/proof`) {
      const { ops } = JSON.parse(String(init?.body)) as { ops: unknown[] };
      return Response.json({ data: { applied: ops.length, refused: [], counts: { favourites: 1, rejected: 0 } } });
    }
    if (url === `/api/g/${SLUG}/lists` && init?.method === 'POST') {
      const { name } = JSON.parse(String(init.body)) as { name: string };
      return Response.json({ data: { id: 'aaaaaaaa-0000-4000-8000-000000000003', name, shared: false, photos: [] } }, { status: 201 });
    }
    if (String(url).startsWith(`/api/g/${SLUG}/lists/`) && init?.method === 'PATCH') {
      const { name } = JSON.parse(String(init.body)) as { name: string };
      return Response.json({ data: { id: String(url).split('/').pop(), name } });
    }
    if (String(url).startsWith(`/api/g/${SLUG}/lists/`) && init?.method === 'DELETE') return Response.json({ data: { id: String(url).split('/').pop() } });
    return Response.json({ error: 'Not found', errorCode: 'NOT_FOUND' }, { status: 404 });
  });
  window.history.replaceState(null, '', `/g/${SLUG}`);
  resetPreviewToken();
});

afterEach(() => {
  removeView?.();
  removeView = null;
  fetchMock.mockReset();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.head.querySelectorAll('script').forEach((s) => s.remove());
});

describe('photoPanelLabel', () => {
  it.each([
    [{ lists: false, retouch: false, notes: false }, null],
    [{ lists: true, retouch: false, notes: false }, 'Lists'],
    [{ lists: false, retouch: false, notes: true }, 'Notes'],
    [{ lists: true, retouch: false, notes: true }, 'Lists & notes'],
    [{ lists: true, retouch: true, notes: false }, 'Lists & retouch'],
    [{ lists: false, retouch: true, notes: true }, 'Retouch & notes'],
    [{ lists: true, retouch: true, notes: true }, 'Details'],
  ])('%j → %s', (parts, label) => expect(photoPanelLabel(parts)).toBe(label));
});

describe('Add to list in the lightbox', () => {
  const openPanel = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Photo 1 of 5' }));
    const viewer = screen.getByRole('dialog', { name: 'Photo viewer' });
    fireEvent.click(within(viewer).getByRole('button', { name: 'Lists' }));
    return within(viewer).getByRole('region', { name: 'Add to list' });
  };

  it('a checkbox per list for the photo shown; ticking one is a list op', async () => {
    mount();
    const picker = openPanel();
    const album = within(picker).getByRole('checkbox', { name: 'Album' });
    expect(album).not.toBeChecked();
    fireEvent.click(album);
    expect(album).toBeChecked();
    await flush();
    await waitFor(() => expect(proofOps()).toEqual([{ op: 'list', list: ALBUM, photo: P1, on: true }]));
  });

  it('New list creates it and puts the photo in it', async () => {
    mount();
    const picker = openPanel();
    fireEvent.click(within(picker).getByRole('button', { name: 'New list' }));
    fireEvent.change(within(picker).getByRole('textbox', { name: 'New list name' }), { target: { value: 'Print wall' } });
    fireEvent.click(within(picker).getByRole('button', { name: 'Create' }));
    expect(await within(picker).findByRole('checkbox', { name: 'Print wall' })).toBeChecked();
    expect(listCalls()).toEqual([[`/api/g/${SLUG}/lists`, 'POST', { name: 'Print wall' }]]);
    await flush();
    await waitFor(() => expect(proofOps()).toEqual([{ op: 'list', list: 'aaaaaaaa-0000-4000-8000-000000000003', photo: P1, on: true }]));
  });

  it('ten lists: no New list, a line says so', () => {
    const lists = Array.from({ length: 10 }, (_, i) => ({ id: `aaaaaaaa-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, name: `List ${i + 1}`, shared: false, photos: [] }));
    mount({ ...ME, lists });
    const picker = openPanel();
    expect(within(picker).queryByRole('button', { name: 'New list' })).toBeNull();
    expect(within(picker).getByText('You have 10 lists, the most there can be.')).toBeInTheDocument();
  });
});

describe('the lists in the review', () => {
  const openReview = () => {
    window.history.replaceState(null, '', `/g/${SLUG}#selection`);
    mount();
    return screen.getByRole('tablist', { name: 'Favourites and lists' });
  };

  it('Favourites, then a tab per list with its count; a list tab shows its photos with Remove', async () => {
    const tabs = openReview();
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Favourites1', 'Album1', 'Grandma0']);
    fireEvent.click(within(tabs).getByRole('tab', { name: /Album/ }));
    const photos = screen.getByRole('list', { name: 'Photos in Album' });
    fireEvent.click(within(photos).getByRole('button', { name: 'Remove photo 1 from Album' }));
    expect(screen.getByText('No photos in this list yet. Open a photo and use Add to list.')).toBeInTheDocument();
    await flush();
    await waitFor(() => expect(proofOps()).toEqual([{ op: 'list', list: ALBUM, photo: P2, on: false }]));
  });

  it('Rename and Delete list (asked first); the review falls back to Favourites', async () => {
    const tabs = openReview();
    fireEvent.click(within(tabs).getByRole('tab', { name: /Grandma/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'List name' }), { target: { value: 'Grandma’s wall' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await within(tabs).findByRole('tab', { name: /Grandma’s wall/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete list' }));
    const confirm = screen.getByRole('group', { name: 'Delete this list?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(within(tabs).queryByRole('tab', { name: /Grandma/ })).toBeNull());
    expect(within(tabs).getByRole('tab', { name: /Favourites/ })).toHaveAttribute('aria-selected', 'true');
    expect(listCalls()).toEqual([
      [`/api/g/${SLUG}/lists/${GRANDMA}`, 'PATCH', { name: 'Grandma’s wall' }],
      [`/api/g/${SLUG}/lists/${GRANDMA}`, 'DELETE', {}],
    ]);
  });

  it('approval mode: the lists come after Approved, Rejected and Undecided', () => {
    window.history.replaceState(null, '', `/g/${SLUG}#selection`);
    mount(ME, { mode: 'approval', filenames: true });
    const tabs = screen.getByRole('tablist', { name: 'Verdicts and lists' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent?.replace(/\d+$/, ''))).toEqual(['Approved', 'Rejected', 'Undecided', 'Album', 'Grandma']);
  });

  it('without lists the review has no tabs in favourites mode', () => {
    window.history.replaceState(null, '', `/g/${SLUG}#selection`);
    mount({ ...ME, lists: [] });
    expect(screen.queryByRole('tablist')).toBeNull();
  });
});
