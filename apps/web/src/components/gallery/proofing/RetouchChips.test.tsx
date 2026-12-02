import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewProofing } from '@/lib/edge/gallery/view';
import type { VisitorState } from '@/lib/proofing/state';
import { injectView, pageView, photo } from '@/lib/testing/galleryViews';

import { GalleryApp } from '../GalleryApp';
import { resetPreviewToken } from '../hooks';

/** Retouch chips in the lightbox (plan p07 T7.10, D7.15): through the store's proof queue, locked with the selection. */
const PROOFING: ViewProofing = { mode: 'favourites', included: 50, notes: true, retouch: true, filenames: false, identify: 'name', readOnly: false, turnstileSiteKey: 'site' };
const P2 = photo(2)[0];
const ME: VisitorState = {
  name: 'Maria',
  email: null,
  selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null },
  favourites: [],
  rejected: [],
  lists: [],
  retouch: { [P2]: ['crop'] },
};
const PROOF_URL = '/g/maria-jonas-k2m4/proof';

let removeView: (() => void) | null = null;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const proofOps = () => fetchMock.mock.calls.filter(([url]) => url === PROOF_URL).flatMap(([, init]) => (JSON.parse(String(init?.body)) as { ops: unknown[] }).ops);

function mount(proofing: Partial<ViewProofing> = {}, me: VisitorState | null = ME) {
  removeView = injectView(pageView({ purpose: 'selection' }, { proofing: { ...PROOFING, ...proofing }, me }));
  render(<GalleryApp />);
  fireEvent.click(screen.getByRole('button', { name: 'Photo 2 of 5' }));
  return screen.getByRole('dialog', { name: 'Photo viewer' });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async (url, init) => {
    if (url === PROOF_URL) {
      const { ops } = JSON.parse(String(init?.body)) as { ops: unknown[] };
      return Response.json({ data: { applied: ops.length, refused: [], counts: { favourites: 0, rejected: 0 } } });
    }
    if (String(url).startsWith('/api/g/maria-jonas-k2m4/notes')) return Response.json({ data: [] });
    return Response.json({ error: 'Not found', errorCode: 'NOT_FOUND' }, { status: 404 });
  });
  window.history.replaceState(null, '', '/g/maria-jonas-k2m4');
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

const chip = (panel: HTMLElement, name: string) => within(panel).getByRole('button', { name });

describe('retouch chips in the lightbox', () => {
  it('Details opens the chips (the saved one pressed) between the lists and the thread; a press is a proof op', async () => {
    const viewer = mount();
    fireEvent.click(within(viewer).getByRole('button', { name: 'Details' }));
    const panel = within(viewer).getByRole('complementary', { name: 'Details' });
    const group = within(panel).getByRole('region', { name: 'Ask for a retouch' });
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['Remove object', 'Black & white', 'Brighter', 'Crop tighter', 'Skin softening']);
    expect(chip(group, 'Crop tighter')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(chip(group, 'Black & white'));
    fireEvent.click(chip(group, 'Crop tighter'));
    expect(chip(group, 'Black & white')).toHaveAttribute('aria-pressed', 'true');
    expect(chip(group, 'Crop tighter')).toHaveAttribute('aria-pressed', 'false');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    await waitFor(() =>
      expect(proofOps()).toEqual([
        { op: 'retouch', photo: P2, kind: 'black-white', on: true },
        { op: 'retouch', photo: P2, kind: 'crop', on: false },
      ]),
    );
  });

  it('a submitted selection locks them, with the reason', () => {
    const viewer = mount({}, { ...ME, selection: { ...ME.selection, submittedAt: '2026-12-02T10:00:00.000Z', submitCount: 1 } });
    fireEvent.click(within(viewer).getByRole('button', { name: 'Details' }));
    const group = within(viewer).getByRole('region', { name: 'Ask for a retouch' });
    expect(within(group).getAllByRole('button').every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    expect(within(group).getByText('Your selection is submitted. Choose Make a change to edit it.')).toBeInTheDocument();
  });

  it.each([
    [{ notes: false }, 'Lists & retouch', true],
    [{ retouch: false }, 'Lists & notes', false],
  ])('the toggle names what the panel holds (%j → %s)', (proofing, label, chips) => {
    const viewer = mount(proofing);
    fireEvent.click(within(viewer).getByRole('button', { name: label }));
    expect(within(viewer).queryByRole('region', { name: 'Ask for a retouch' }) !== null).toBe(chips);
  });

  it('with both off the panel holds the lists alone', () => {
    const viewer = mount({ notes: false, retouch: false });
    expect(within(viewer).getByRole('button', { name: 'Lists' })).toBeInTheDocument();
  });

  it('a preview has no panel', () => {
    const viewer = mount({ readOnly: true });
    expect(within(viewer).queryByRole('button', { name: /Lists|Retouch|Notes|Details/ })).toBeNull();
  });
});
