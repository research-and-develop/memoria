import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { thumbKey } from '@/lib/galleries/keys';
import { GALLERY_ID, gateView, injectView, MEDIA, pageView, photo, SET_A, SET_B } from '@/lib/testing/galleryViews';

import { GalleryApp } from './GalleryApp';
import { resetPreviewToken } from './hooks';

let removeView: (() => void) | null = null;
const mount = (view: unknown) => {
  removeView = injectView(view);
};

const fetchMock = vi.fn<(url: string) => Promise<Response>>();
const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  // jsdom has no layout: give the grid a width so the photos are placed.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async (url) => {
    const set = new URL(url, 'http://x').searchParams.get('set');
    const cursor = new URL(url, 'http://x').searchParams.get('cursor');
    if (set === SET_B) return Response.json({ data: { setId: SET_B, photos: [photo(8), photo(9)], next: null } });
    if (set === SET_A && cursor === 'c1') return Response.json({ data: { setId: SET_A, photos: [photo(4), photo(5)], next: null } });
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

describe('GalleryApp', () => {
  it('renders the fixed placeholder on the server (the shell, and the hydration render)', () => {
    mount(pageView());
    const html = renderToString(<GalleryApp />);
    expect(html).toBe('<main id="gallery" aria-busy="true"></main>');
  });

  it('then the gallery from the inline JSON: title, date, welcome note as text, photos by key', () => {
    mount(pageView({ welcome: '<b>Hello</b> there' }));
    render(<GalleryApp />);
    expect(screen.getByRole('heading', { level: 1, name: 'Maria & Jonas' })).toBeInTheDocument();
    expect(screen.getByText('14 September 2026')).toBeInTheDocument();
    // Plain text: the markup shows as written, never as HTML.
    expect(screen.getByText('<b>Hello</b> there')).toBeInTheDocument();
    const first = screen.getByRole('img', { name: 'Photo 1 of 5' });
    const [id, , , , rev, ext] = photo(1);
    expect(first).toHaveAttribute('src', `${MEDIA}/${thumbKey(GALLERY_ID, id, rev, ext)}`);
    expect(first).toHaveAttribute('loading', 'lazy');
    expect(screen.getAllByRole('img', { name: /^Photo \d of 5$/ })).toHaveLength(3);
  });

  it('dates read in the studio locale from the view (plan p04 T4.11); a calendar date never moves', () => {
    mount(pageView({}, { studio: { name: 'Lumen Studio', website: null, locale: 'bg-BG', timeZone: 'Pacific/Kiritimati', logo: { light: null, dark: null } } }));
    render(<GalleryApp />);
    expect(screen.getByText(/^14 септември 2026/)).toBeInTheDocument();
  });

  it.each([
    ['an unknown version', { ...pageView(), v: 2 }],
    ['broken JSON', '{"v":1,'],
  ])('%s → a notice, not a broken page', (_label, view) => {
    mount(view);
    render(<GalleryApp />);
    expect(screen.getByRole('heading', { name: 'This gallery is not available' })).toBeInTheDocument();
  });

  it('a gate view shows the gate, with Turnstile from the view (no AppProvider)', () => {
    mount(gateView());
    render(<GalleryApp />);
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(screen.queryByRole('img')).toBeNull();
    // The prop-only widget renders without a provider and loads the Turnstile script.
    expect(document.head.querySelector('script[src*="challenges.cloudflare.com/turnstile"]')).not.toBeNull();
  });

  it.each([
    ['light: the light logo', 'light', { light: 'https://m.example/l.png', dark: 'https://m.example/d.png' }, 'https://m.example/l.png', false],
    ['dark: the dark logo', 'dark', { light: 'https://m.example/l.png', dark: 'https://m.example/d.png' }, 'https://m.example/d.png', false],
    ['auto: the browser picks by its colour scheme', 'auto', { light: 'https://m.example/l.png', dark: 'https://m.example/d.png' }, 'https://m.example/l.png', true],
  ] as const)('the header logo (plan p04 T4.8), %s', (_label, theme, logo, src, picture) => {
    mount(pageView({ theme }, { studio: { name: 'Lumen Studio', website: 'https://lumen.example', locale: 'en-GB', timeZone: 'UTC', logo } }));
    const { container } = render(<GalleryApp />);
    const img = within(screen.getByRole('link', { name: 'Lumen Studio' })).getByRole('img', { name: 'Lumen Studio' });
    expect(img).toHaveAttribute('src', src);
    expect(container.querySelector('source[media="(prefers-color-scheme: dark)"]')?.getAttribute('srcset') ?? null).toBe(picture ? 'https://m.example/d.png' : null);
  });

  it('the studio links to its website in a new tab without the referrer', () => {
    mount(pageView());
    render(<GalleryApp />);
    const link = screen.getByRole('link', { name: 'Lumen Studio' });
    expect(link).toHaveAttribute('href', 'https://lumen.example');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('strips ?preview= from the address bar (hash kept) and forwards it to /data on a set switch', async () => {
    window.history.replaceState(null, '', '/g/maria-jonas-k2m4?preview=123.abc#welcome');
    mount(pageView());
    render(<GalleryApp />);
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#welcome');
    fireEvent.click(screen.getByRole('tab', { name: /Party/ }));
    expect(await screen.findByRole('img', { name: 'Photo 1 of 2' })).toBeInTheDocument();
    expect(urls()).toEqual([`/g/maria-jonas-k2m4/data?set=${SET_B}&preview=123.abc`]);
  });

  it('switching back to a loaded set fetches nothing', async () => {
    mount(pageView());
    render(<GalleryApp />);
    fireEvent.click(screen.getByRole('tab', { name: /Party/ }));
    await screen.findByRole('img', { name: 'Photo 1 of 2' });
    fireEvent.click(screen.getByRole('tab', { name: /Ceremony/ }));
    expect(screen.getByRole('img', { name: 'Photo 3 of 5' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('Show more photos loads the next page by cursor and appends it, in order', async () => {
    mount(pageView());
    render(<GalleryApp />);
    fireEvent.click(screen.getByRole('button', { name: 'Show more photos' }));
    expect(await screen.findByRole('img', { name: 'Photo 5 of 5' })).toBeInTheDocument();
    expect(urls()).toEqual([`/g/maria-jonas-k2m4/data?set=${SET_A}&cursor=c1`]);
    const names = screen.getAllByRole('img', { name: /^Photo/ }).map((img) => img.getAttribute('src'));
    expect(names.map((src) => src?.split('/')[5])).toEqual([1, 2, 3, 4, 5].map((n) => photo(n)[0]));
    expect(screen.queryByRole('button', { name: 'Show more photos' })).toBeNull();
  });

  it('a page that cannot be loaded offers Try again', async () => {
    fetchMock.mockImplementation(async () => Response.json({ error: 'x', errorCode: 'GALLERY_UNAVAILABLE' }, { status: 503 }));
    mount(pageView());
    render(<GalleryApp />);
    fireEvent.click(screen.getByRole('button', { name: 'Show more photos' }));
    expect(await screen.findByText('These photos could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('a photo is a button; opening it puts its id in the hash', () => {
    mount(pageView());
    render(<GalleryApp />);
    const button = screen.getByRole('button', { name: 'Photo 2 of 5' });
    fireEvent.click(button);
    expect(window.location.hash).toBe(`#p=${photo(2)[0]}`);
  });

  it.each([
    ['selection', true],
    ['sharing', false],
  ] as const)('the right-click deterrent on a %s gallery: %s', (purpose, cancelled) => {
    mount(pageView({ purpose, protect: purpose === 'selection' }));
    render(<GalleryApp />);
    const img = screen.getByRole('img', { name: 'Photo 1 of 5' });
    // fireEvent returns false when a handler called preventDefault.
    expect(fireEvent.contextMenu(img)).toBe(!cancelled);
    expect(img.getAttribute('draggable')).toBe(cancelled ? 'false' : null);
  });

  it('no cover → the title without a photo; one set → no set navigation', () => {
    mount(pageView({ cover: null }, { sets: [{ id: SET_A, name: 'All', count: 3 }], page: { setId: SET_A, photos: [photo(1), photo(2), photo(3)], next: null } }));
    render(<GalleryApp />);
    expect(screen.getByRole('heading', { level: 1, name: 'Maria & Jonas' })).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('button', { name: 'View gallery' })).toBeNull();
  });

  it('an empty gallery says so', () => {
    mount(pageView({}, { sets: [], page: null }));
    render(<GalleryApp />);
    expect(screen.getByText('No photos here yet.')).toBeInTheDocument();
  });

  it('without a public media domain the grid shows the placeholders, still named', () => {
    mount(pageView({}, { media: null }));
    render(<GalleryApp />);
    expect(screen.queryByRole('img', { name: /^Photo/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Photo 1 of 5' })).toBeInTheDocument();
  });

  describe('Share', () => {
    it('copies the link without its query when the Web Share API is missing', async () => {
      const writeText = vi.fn(async () => {});
      vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } });
      window.history.replaceState(null, '', '/g/maria-jonas-k2m4?x=1');
      mount(pageView());
      render(<GalleryApp />);
      const header = screen.getByRole('link', { name: 'Lumen Studio' }).parentElement!;
      await act(async () => fireEvent.click(within(header).getByRole('button', { name: 'Share' })));
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/g/maria-jonas-k2m4`);
      expect(screen.getByRole('status')).toHaveTextContent('Link copied');
    });

    it('uses the Web Share API where present', async () => {
      const share = vi.fn(async () => {});
      vi.stubGlobal('navigator', { ...navigator, share });
      mount(pageView());
      render(<GalleryApp />);
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Share' })));
      expect(share).toHaveBeenCalledWith({ title: 'Maria & Jonas', url: `${window.location.origin}/g/maria-jonas-k2m4` });
    });
  });
});
