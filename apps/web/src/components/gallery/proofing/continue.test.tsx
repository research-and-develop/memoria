import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewProofing } from '@/lib/edge/gallery/view';
import type { VisitorState } from '@/lib/proofing/state';
import { injectView, pageView, photo } from '@/lib/testing/galleryViews';

import { GalleryApp } from '../GalleryApp';
import { resetPreviewToken } from '../hooks';

/** *Continue on another device* in the browser (plan p07 D7.16): the parameter stripped; the link and its warning. */
const PROOFING: ViewProofing = { mode: 'favourites', included: null, notes: false, retouch: false, filenames: false, identify: 'name', readOnly: false, turnstileSiteKey: 'site' };
const ME: VisitorState = {
  name: 'Maria',
  email: null,
  selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null },
  favourites: [photo(1)[0]],
  rejected: [],
  lists: [],
  retouch: {},
};
const LINK = 'https://gallery.example.test/g/maria-jonas-k2m4?continue=token';

let removeView: (() => void) | null = null;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

function mount(me: VisitorState | null = ME) {
  removeView = injectView(pageView({ purpose: 'selection' }, { proofing: PROOFING, me }));
  render(<GalleryApp />);
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async (url) =>
    url === '/api/g/maria-jonas-k2m4/continue'
      ? Response.json({ data: { url: LINK, expiresAt: '2026-12-09T10:00:00.000Z' } })
      : Response.json({ error: 'Not found', errorCode: 'NOT_FOUND' }, { status: 404 }),
  );
  resetPreviewToken();
});

afterEach(() => {
  removeView?.();
  removeView = null;
  fetchMock.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Continue on another device', () => {
  it('the page removes ?continue= from the address bar (the hash and other parameters kept)', async () => {
    window.history.replaceState(null, '', '/g/maria-jonas-k2m4?continue=abc.123.mac&x=1#photos');
    mount();
    await waitFor(() => expect(window.location.search).toBe('?x=1'));
    expect(window.location.hash).toBe('#photos');
  });

  it('the review: Get a link → the link to copy, with what it means', async () => {
    window.history.replaceState(null, '', '/g/maria-jonas-k2m4#selection');
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mount();
    expect(await screen.findByText(/Anyone with this link can change your selection/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Get a link' }));
    const field = (await screen.findByLabelText('Your link')) as HTMLInputElement;
    expect(field.value).toBe(LINK);
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/g/maria-jonas-k2m4/continue')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(LINK));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
  });

  it('not identified yet: no link to offer', async () => {
    window.history.replaceState(null, '', '/g/maria-jonas-k2m4#selection');
    mount(null);
    await screen.findByRole('heading', { name: 'Your selection' });
    expect(screen.queryByRole('button', { name: 'Get a link' })).toBeNull();
  });
});
