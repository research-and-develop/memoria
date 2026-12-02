import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewPhoto, ViewProofing } from '@/lib/edge/gallery/view';
import type { VisitorState } from '@/lib/proofing/state';
import { injectView, pageView, photo, SET_A } from '@/lib/testing/galleryViews';

import { GalleryApp } from '../GalleryApp';
import { resetPreviewToken } from '../hooks';
import { approvalLabel } from './FavouritesBar';

/** Approval mode on the page (plan p07 D7.18, T7.13): the buttons, `A`/`X`/`0`, filenames, the review's tabs. */
const PROOFING: ViewProofing = { mode: 'approval', included: 50, notes: false, retouch: false, filenames: true, identify: 'name', readOnly: false, turnstileSiteKey: 'site' };
const named = (n: number): ViewPhoto => {
  const [id, w, h, color, rev, ext] = photo(n);
  return [id, w, h, color, rev, ext, `DSC_${String(4700 + n)}.jpg`];
};
const [P1, P2, P3] = [named(1)[0], named(2)[0], named(3)[0]];
const ME: VisitorState = {
  name: 'Maria',
  email: null,
  selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null },
  favourites: [P1],
  rejected: [P2],
  lists: [],
  retouch: {},
};

let removeView: (() => void) | null = null;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const proofOps = () =>
  fetchMock.mock.calls.filter(([url]) => url === '/g/maria-jonas-k2m4/proof').flatMap(([, init]) => (JSON.parse(String(init?.body)) as { ops: unknown[] }).ops);

function mount(me: VisitorState | null = ME) {
  removeView = injectView(
    pageView(
      { purpose: 'selection' },
      {
        proofing: PROOFING,
        me,
        sets: [{ id: SET_A, name: 'Ceremony', count: 3 }],
        page: { setId: SET_A, photos: [named(1), named(2), named(3)], next: null },
      },
    ),
  );
  render(<GalleryApp />);
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async (url, init) => {
    if (url === '/g/maria-jonas-k2m4/proof') {
      const ops = (JSON.parse(String(init?.body)) as { ops: unknown[] }).ops;
      return Response.json({ data: { applied: ops.length, refused: [], counts: { favourites: 1, rejected: 1 } } });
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('approval mode (D7.18)', () => {
  it('each tile: Approve and Reject (pressed as the visitor left them), the filename; no heart', () => {
    mount();
    expect(screen.queryByRole('button', { name: /^Favourite/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Approve photo 1 of 3' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Reject photo 2 of 3' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Approve photo 3 of 3' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('DSC_4703.jpg')).toBeTruthy();
  });

  it('a verdict is one op; pressing the pressed one clears it', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Approve photo 3 of 3' }));
    expect(screen.getByRole('button', { name: 'Approve photo 3 of 3' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Reject photo 1 of 3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reject photo 2 of 3' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(proofOps()).toEqual([
      { op: 'verdict', photo: P3, value: 'approve' },
      { op: 'verdict', photo: P1, value: 'reject' },
      { op: 'verdict', photo: P2, value: 'none' },
    ]);
  });

  it('the lightbox: A approves, X rejects, 0 clears; the filename beside the counter', async () => {
    window.history.replaceState(null, '', `/g/maria-jonas-k2m4#p=${P3}`);
    mount();
    const viewer = await screen.findByRole('dialog', { name: 'Photo viewer' });
    expect(within(viewer).getByText('3 of 3 · DSC_4703.jpg')).toBeTruthy();
    const approve = () => within(viewer).getByRole('button', { name: 'Approve photo 3 of 3' }).getAttribute('aria-pressed');
    const reject = () => within(viewer).getByRole('button', { name: 'Reject photo 3 of 3' }).getAttribute('aria-pressed');
    fireEvent.keyDown(viewer, { key: 'a' });
    expect([approve(), reject()]).toEqual(['true', 'false']);
    fireEvent.keyDown(viewer, { key: 'X' });
    expect([approve(), reject()]).toEqual(['false', 'true']);
    fireEvent.keyDown(viewer, { key: '0' });
    expect([approve(), reject()]).toEqual(['false', 'false']);
    // `F` is for hearts only.
    fireEvent.keyDown(viewer, { key: 'f' });
    expect([approve(), reject()]).toEqual(['false', 'false']);
  });

  it('the bar counts approved against the number included, and rejected', () => {
    mount();
    expect(screen.getAllByText(`Approve or reject — ${approvalLabel(1, 1, 50)}`).length).toBeGreaterThan(0);
    expect(approvalLabel(1, 1, 50)).toBe('1 of 50 approved · 1 rejected');
    expect(approvalLabel(4, 0, null)).toBe('4 approved · 0 rejected');
  });

  it('the review: Approved, Rejected and Undecided with counts; each tab its photos with the buttons', async () => {
    window.history.replaceState(null, '', '/g/maria-jonas-k2m4#selection');
    mount();
    const tabs = await screen.findByRole('tablist', { name: 'Verdicts' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Approved1', 'Rejected1', 'Undecided1']);
    const panel = () => screen.getByRole('tabpanel');
    expect(within(panel()).getByText('DSC_4701.jpg')).toBeTruthy();
    fireEvent.click(within(tabs).getByRole('tab', { name: /Undecided/ }));
    expect(within(panel()).getByText('DSC_4703.jpg')).toBeTruthy();
    fireEvent.click(within(panel()).getByRole('button', { name: 'Approve photo 1' }));
    await waitFor(() => expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Approved2', 'Rejected1', 'Undecided0']));
    expect(within(panel()).getByText('Every photo has a verdict.')).toBeTruthy();
    // The review's summary and the phone bar both say it.
    expect(screen.getAllByText('2 of 50 approved').length).toBeGreaterThanOrEqual(1);
  });
});
