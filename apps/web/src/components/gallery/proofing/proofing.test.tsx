import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewProofing } from '@/lib/edge/gallery/view';
import type { VisitorState } from '@/lib/proofing/state';
import { injectView, pageView, photo } from '@/lib/testing/galleryViews';

import { GalleryApp } from '../GalleryApp';
import { resetPreviewToken } from '../hooks';
import { favouritesLabel } from './FavouritesBar';
import { selectionStatus } from './SelectionReview';

/** The client's proofing on the page (plan p07 T7.5): hearts, the bar, identify, the review, `F`. */
const PROOFING: ViewProofing = { mode: 'favourites', included: 50, notes: true, retouch: true, filenames: false, identify: 'name', readOnly: false, turnstileSiteKey: 'site' };
const P1 = photo(1)[0];
const ME: VisitorState = {
  name: 'Maria',
  email: null,
  selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null },
  favourites: [P1],
  rejected: [],
  lists: [],
  retouch: {},
};

let removeView: (() => void) | null = null;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const calls = () => fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null }));

function mount(proofing: Partial<ViewProofing> | null = {}, me: VisitorState | null = ME) {
  removeView = injectView(pageView({ purpose: 'selection' }, { proofing: proofing === null ? null : { ...PROOFING, ...proofing }, me }));
  render(<GalleryApp />);
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async (url, init) => {
    if (url === '/g/maria-jonas-k2m4/proof') {
      const ops = (JSON.parse(String(init?.body)) as { ops: unknown[] }).ops;
      return Response.json({ data: { applied: ops.length, refused: [], counts: { favourites: 0, rejected: 0 } } });
    }
    if (url.endsWith('/selection/submit')) {
      return Response.json({ data: { selection: { submittedAt: '2026-11-27T10:00:00.000Z', reopenedAt: null, submitCount: 1, note: 'For the album' }, count: 1 } });
    }
    if (url.endsWith('/selection/reopen')) {
      return Response.json({ data: { selection: { submittedAt: null, reopenedAt: '2026-11-27T11:00:00.000Z', submitCount: 1, note: 'For the album' }, count: 1 } });
    }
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
  document.head.querySelectorAll('script').forEach((s) => s.remove());
});

const heart = (n: number) => screen.getByRole('button', { name: `Favourite photo ${n} of 5` });

describe('hearts and the favourites bar', () => {
  it('a heart per photo shows what is chosen; a click toggles it at once and the count follows', () => {
    mount();
    expect(heart(1)).toHaveAttribute('aria-pressed', 'true');
    expect(heart(2)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Choose your favourites — 1 of 50 included')).toBeInTheDocument();
    fireEvent.click(heart(2));
    expect(heart(2)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Choose your favourites — 2 of 50 included')).toBeInTheDocument();
    expect(screen.getAllByRole('progressbar', { name: 'Favourites chosen' })[0]).toHaveAttribute('aria-valuenow', '2');
    // A heart does not open the photo.
    expect(window.location.hash).toBe('');
  });

  it('no number included: the count alone, no bar', () => {
    mount({ included: null });
    expect(screen.getByText('Your favourites — 1 favourite')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('a submitted selection: hearts disabled, the bar says it was sent', () => {
    mount({}, { ...ME, selection: { ...ME.selection, submittedAt: '2026-11-27T10:00:00.000Z' } });
    expect(heart(1)).toBeDisabled();
    expect(screen.getByText('Selection sent — 1 of 50 included')).toBeInTheDocument();
  });

  it('a preview of a draft: read-only, no hearts', () => {
    mount({ readOnly: true });
    expect(screen.getByText('Preview: choosing favourites starts when the gallery is published.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Favourite/ })).toBeNull();
  });

  it('proofing off, or approval mode: no hearts and no bar', () => {
    mount(null);
    expect(screen.queryByRole('button', { name: /^Favourite/ })).toBeNull();
    removeView?.();
  });

  it.each([
    [12, 50, '12 of 50 included'],
    [1, null, '1 favourite'],
    [3, null, '3 favourites'],
  ])('favouritesLabel(%i, %s) → %s', (count, included, label) => {
    expect(favouritesLabel(count, included)).toBe(label);
  });
});

describe('who you are', () => {
  it('the first heart of a new visitor opens the dialog (name required, email optional); cancel drops the heart', () => {
    mount({}, null);
    fireEvent.click(heart(2));
    const dialog = screen.getByRole('dialog', { name: 'Who is choosing?' });
    expect(within(dialog).getByLabelText('Your name')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Your email (optional)')).toBeInTheDocument();
    expect(within(dialog).getByText('What you enter is shown to Lumen Studio with your favourites.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Who is choosing?' })).toBeNull();
    expect(heart(2)).toHaveAttribute('aria-pressed', 'false');
  });

  it('either: one box; none: no field', () => {
    mount({ identify: 'either' }, null);
    fireEvent.click(heart(1));
    expect(screen.getByLabelText('Your email or name')).toBeInTheDocument();
    removeView?.();
  });

  it('a name the parser refuses is said in the field, nothing is sent', async () => {
    mount({}, null);
    fireEvent.click(heart(2));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Enter your name.')).toBeInTheDocument();
    expect(calls().filter((c) => c.url.includes('/visitor'))).toEqual([]);
  });
});

describe('Review & submit', () => {
  it('opens #selection; Remove with Undo; Submit flushes first, then shows Sent and Make a change', async () => {
    mount();
    fireEvent.click(heart(2));
    fireEvent.click(screen.getByRole('button', { name: 'Review & submit' }));
    expect(window.location.hash).toBe('#selection');
    expect(await screen.findByRole('heading', { name: 'Your selection' })).toBeInTheDocument();
    expect(screen.getByText('48 more included photos available')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove selected photo 2' }));
    expect(screen.getByText('Removed from your selection.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByRole('button', { name: 'Submit 2 photos' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('A note for the studio (optional)'), { target: { value: 'For the album' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit 2 photos' }));
    });
    await waitFor(() => expect(screen.getByText('Sent to Lumen Studio')).toBeInTheDocument());
    const urls = calls().map((c) => c.url);
    expect(urls.indexOf('/g/maria-jonas-k2m4/proof')).toBeLessThan(urls.indexOf('/api/g/maria-jonas-k2m4/selection/submit'));
    expect(calls().find((c) => c.url.endsWith('/submit'))?.body).toEqual({ note: 'For the album' });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Make a change' }));
    });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Submit/ })).toBeInTheDocument());
  });

  it.each([
    [50, 50, 'Perfect — exactly your 50', false],
    [42, 50, '8 more included photos available', false],
    [49, 50, '1 more included photo available', false],
    [52, 50, '52 selected — 2 over the 50 included', true],
    [3, null, '3 photos selected', false],
  ])('selectionStatus(%i, %s) → %s', (count, included, text, over) => {
    expect(selectionStatus(count, included)).toEqual({ text, over });
  });
});

describe('the lightbox', () => {
  it('shows the heart for the open photo, and F toggles it', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Photo 2 of 5' }));
    const viewer = screen.getByRole('dialog', { name: 'Photo viewer' });
    const lightboxHeart = within(viewer).getByRole('button', { name: 'Favourite photo 2 of 5' });
    expect(lightboxHeart).toHaveAttribute('aria-pressed', 'false');
    fireEvent.keyDown(viewer, { key: 'f' });
    expect(within(viewer).getByRole('button', { name: 'Favourite photo 2 of 5' })).toHaveAttribute('aria-pressed', 'true');
  });
});
