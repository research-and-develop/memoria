import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewDownloads } from '@/lib/edge/gallery/view';
import type { VisitorState } from '@/lib/proofing/state';
import { injectView, pageView, SET_A, SET_B } from '@/lib/testing/galleryViews';

import { GalleryApp } from '../GalleryApp';
import { resetPreviewToken } from '../hooks';
import { zipStatusText } from './ZipPanel';

/** The ZIP panel on the page (plan p09 T9.4): Download all and set, progress, Retry from the failed photo, Cancel. */
const SLUG = 'maria-jonas-k2m4';
const DOWNLOADS: ViewDownloads = { sizes: ['web', 'full'], pin: false, identify: 'name', turnstileSiteKey: 'site' };
const ME: VisitorState = { name: 'Maria', email: null, selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null }, favourites: [], rejected: [], lists: [], retouch: {} };
const file = (n: number, setId: string) => ({ photoId: `p${n}`, setId, name: `IMG_${n}.jpg`, bytes: 3, url: `https://r2.example.test/p${n}` });

let removeView: (() => void) | null = null;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
let pages: { files: ReturnType<typeof file>[]; next: string | null }[];
let failing: Set<string>;
let hold: Promise<void> | null;
const saved: string[] = [];
const bodies = () => fetchMock.mock.calls.filter(([url]) => url === `/g/${SLUG}/download`).map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.stubGlobal('fetch', fetchMock);
  saved.length = 0;
  pages = [];
  failing = new Set();
  hold = null;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (this.download) saved.push(this.download);
  });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  fetchMock.mockImplementation(async (url) => {
    if (url === `/g/${SLUG}/download`) return Response.json({ data: pages.shift() ?? { files: [], next: null } });
    if (url.startsWith('https://r2.example.test/')) {
      if (hold) await hold;
      const id = url.split('/').pop()!;
      // A 404 from storage is not retried (a network error would wait 1 s and 4 s first): the same stop.
      if (failing.has(id)) return new Response('gone', { status: 404 });
      return new Response(new Blob([`bytes of ${id}`]));
    }
    return Response.json({ error: 'Not found', errorCode: 'NOT_FOUND' }, { status: 404 });
  });
  removeView = injectView(pageView({ purpose: 'sharing' }, { downloads: DOWNLOADS, proofing: null, me: ME }));
  window.history.replaceState(null, '', `/g/${SLUG}`);
  resetPreviewToken();
});

afterEach(() => {
  removeView?.();
  removeView = null;
  fetchMock.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const panel = () => screen.getByRole('region', { name: /^Download/ });

describe('the ZIP panel', () => {
  it('registers its runner: Download all appears, builds one ZIP with set folders, then says it is done', async () => {
    pages = [{ files: [file(1, SET_A), file(2, SET_B)], next: null }];
    render(<GalleryApp />);
    await userEvent.click(await screen.findByRole('button', { name: 'Download all' }));
    await waitFor(() => expect(saved).toEqual(['Maria & Jonas.zip']));
    expect(within(panel()).getByText('Downloaded 2 photos.')).toBeInTheDocument();
    expect(bodies()).toEqual([expect.objectContaining({ kind: 'all', size: 'full' })]);
    await userEvent.click(within(panel()).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('region', { name: /^Download/ })).toBeNull();
  });

  it('shows the progress against the view’s count while running; Cancel stops it', async () => {
    let release!: () => void;
    hold = new Promise((r) => (release = r));
    pages = [{ files: [file(1, SET_A), file(2, SET_A)], next: null }];
    render(<GalleryApp />);
    const set = await screen.findAllByRole('button', { name: 'Download set' });
    await userEvent.click(set[0]!);
    expect(await within(panel()).findByRole('progressbar', { name: 'Photos downloaded' })).toHaveAttribute('aria-valuemax', '5');
    expect(within(panel()).getByRole('heading', { name: 'Download: Ceremony' })).toBeInTheDocument();
    await userEvent.click(within(panel()).getByRole('button', { name: 'Cancel' }));
    release();
    expect(await within(panel()).findByText('Cancelled.')).toBeInTheDocument();
    expect(saved).toEqual([]);
  });

  it('a photo that fails: Part 1 is saved, Retry continues from that photo as Part 2', async () => {
    failing = new Set(['p2']);
    pages = [
      { files: [file(1, SET_A), file(2, SET_A), file(3, SET_A)], next: null },
      { files: [file(1, SET_A), file(2, SET_A), file(3, SET_A)], next: null },
    ];
    render(<GalleryApp />);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Download set' }))[0]!);
    expect(await within(panel()).findByText('A photo could not be downloaded. Retry continues from it.')).toBeInTheDocument();
    expect(saved).toEqual(['Maria & Jonas - Ceremony - Part 1.zip']);
    failing = new Set();
    await userEvent.click(within(panel()).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(saved).toEqual(['Maria & Jonas - Ceremony - Part 1.zip', 'Maria & Jonas - Ceremony - Part 2.zip']));
    // One action across both runs: the same id.
    expect(new Set(bodies().map((b) => b.action)).size).toBe(1);
  });
});

describe('zipStatusText', () => {
  const p = (files: number, bytes = 0, partsSaved = 0) => ({ files, bytes, part: 1, partsSaved });
  it.each([
    ['running', null, null, 5, 'Starting…'],
    ['running', null, p(12, 0), 50, '12 of 50 photos'],
    ['running', null, p(12, 1536 * 1024 * 1024, 2), 50, '12 of 50 photos · 1.5 GB · 2 parts saved'],
    ['running', null, p(1, 0, 1), null, '1 photo · 1 part saved'],
    ['queued', null, null, 5, 'Waiting for the current download.'],
    ['paused', null, null, 5, 'Ready to continue.'],
    ['failed', 'Start it again.', p(3), 5, 'Start it again.'],
    ['done', null, p(812, 0, 3), 812, 'Downloaded 812 photos in 3 parts.'],
    ['done', null, p(1, 0, 1), 1, 'Downloaded 1 photo.'],
    ['cancelled', null, p(3, 0, 0), 5, 'Cancelled.'],
    ['cancelled', null, p(3, 0, 2), 5, 'Cancelled. The parts already saved stay in your downloads.'],
  ] as const)('%s %s → %s', (status, message, progress, total, text) => {
    expect(zipStatusText({ status, message }, progress, total)).toBe(text);
  });
});
