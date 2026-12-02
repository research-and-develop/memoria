import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewProofing } from '@/lib/edge/gallery/view';
import type { VisitorState } from '@/lib/proofing/state';
import { injectView, pageView, photo } from '@/lib/testing/galleryViews';

import { GalleryApp } from '../GalleryApp';
import { resetPreviewToken } from '../hooks';

/** Notes in the lightbox (plan p07 T7.9, D7.14): the visitor's thread on the photo shown, through the store. */
// Retouch off: the panel holds the lists and the notes, "Lists & notes" (PhotoPanel.tsx).
const PROOFING: ViewProofing = { mode: 'favourites', included: 50, notes: true, retouch: false, filenames: false, identify: 'name', readOnly: false, turnstileSiteKey: 'site' };
const P2 = photo(2)[0];
const ME: VisitorState = {
  name: 'Maria',
  email: null,
  selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null },
  favourites: [],
  rejected: [],
  lists: [],
  retouch: {},
};
const NOTES_URL = '/api/g/maria-jonas-k2m4/notes';

let removeView: (() => void) | null = null;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const notesCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith(NOTES_URL)).map(([url, init]) => ({ url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null }));

function mount(proofing: Partial<ViewProofing> = {}, me: VisitorState | null = ME) {
  removeView = injectView(pageView({ purpose: 'selection' }, { proofing: { ...PROOFING, ...proofing }, me }));
  render(<GalleryApp />);
  fireEvent.click(screen.getByRole('button', { name: 'Photo 2 of 5' }));
  return screen.getByRole('dialog', { name: 'Photo viewer' });
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async (url, init) => {
    if (url === `${NOTES_URL}?photo_id=${P2}`) {
      return Response.json({
        data: [
          { id: 'n1', author: 'visitor', body: 'Brighter?', createdAt: '2026-11-27T10:00:00.000Z' },
          { id: 'n2', author: 'studio', body: 'Of course, Maria.', createdAt: '2026-11-27T11:00:00.000Z' },
        ],
      });
    }
    if (url === NOTES_URL && init?.method === 'POST') {
      const { body } = JSON.parse(String(init.body)) as { body: string };
      return Response.json({ data: { id: 'n3', author: 'visitor', body, createdAt: '2026-11-27T12:00:00.000Z' } }, { status: 201 });
    }
    if (String(url).startsWith(NOTES_URL)) return Response.json({ data: [] });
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

describe('notes in the lightbox', () => {
  it('Notes opens the photo’s thread (loaded on open); a note sent joins it; keys typed stay in the box', async () => {
    const viewer = mount();
    expect(notesCalls()).toEqual([]);
    const toggle = within(viewer).getByRole('button', { name: 'Lists & notes' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = within(viewer).getByRole('complementary', { name: 'Lists & notes' });
    expect(await within(panel).findByText('Of course, Maria.')).toBeInTheDocument();
    expect(within(panel).getByText('Lumen Studio', { selector: 'span' })).toBeInTheDocument();
    expect(notesCalls()).toEqual([{ url: `${NOTES_URL}?photo_id=${P2}`, method: 'GET', body: null }]);

    const box = within(panel).getByRole('textbox', { name: 'Write to Lumen Studio about this photo' });
    fireEvent.change(box, { target: { value: 'Could you crop it?' } });
    // F and the arrows typed into the box neither favourite nor move.
    fireEvent.keyDown(box, { key: 'f' });
    fireEvent.keyDown(box, { key: 'ArrowRight' });
    expect(within(viewer).getByRole('button', { name: 'Favourite photo 2 of 5' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(viewer).getByText('2 of 5')).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole('button', { name: 'Send' }));
    expect(await within(panel).findByText('Could you crop it?')).toBeInTheDocument();
    expect(notesCalls().at(-1)).toEqual({ url: NOTES_URL, method: 'POST', body: { photoId: P2, body: 'Could you crop it?' } });
    await waitFor(() => expect(box).toHaveValue(''));
  });

  it('someone not yet identified is asked who they are before a first note; nothing is read', async () => {
    const viewer = mount({}, null);
    fireEvent.click(within(viewer).getByRole('button', { name: 'Lists & notes' }));
    const panel = within(viewer).getByRole('complementary', { name: 'Lists & notes' });
    expect(within(panel).queryByRole('textbox')).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Write a note' }));
    expect(await screen.findByRole('dialog', { name: /who/i })).toBeInTheDocument();
    expect(notesCalls()).toEqual([]);
  });

  it.each<[string, Partial<ViewProofing>]>([
    ['without notes', { notes: false }],
    ['read-only', { readOnly: true }],
  ])('a gallery %s has no Notes button', (_label, proofing) => {
    const viewer = mount(proofing);
    expect(within(viewer).queryByRole('button', { name: /notes/i })).toBeNull();
  });
});
