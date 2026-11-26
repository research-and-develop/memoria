import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { displayKey, thumbKey } from '@/lib/galleries/keys';
import { GALLERY_ID, injectView, MEDIA, pageView, photo, SET_A } from '@/lib/testing/galleryViews';

import { GalleryApp } from './GalleryApp';
import { resetPreviewToken } from './hooks';

// jsdom has no PointerEvent: a MouseEvent with a pointer id is enough for the swipe handler.
if (typeof window.PointerEvent === 'undefined') {
  class PointerEventStub extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  }
  vi.stubGlobal('PointerEvent', PointerEventStub);
}

const SLUG_PATH = '/g/maria-jonas-k2m4';
const idOf = (n: number) => photo(n)[0];
const displayOf = (n: number) => {
  const [id, , , , rev, ext] = photo(n);
  return `${MEDIA}/${displayKey(GALLERY_ID, id, rev, ext)}`;
};

let removeView: (() => void) | null = null;
const fetchMock = vi.fn<(url: string) => Promise<Response>>();
const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));

/** The set has 5 photos: the view carries 1–3, page `c1` brings 4–5. */
function mountAt(hash = '') {
  window.history.replaceState(null, '', `${SLUG_PATH}${hash}`);
  removeView = injectView(pageView());
  return render(<GalleryApp />);
}

const dialog = () => screen.getByRole('dialog', { hidden: true });
const counter = () => within(dialog()).getByText(/^\d+ of \d+$/);
/** The lightbox asked for page `c1` on opening: wait until its photos are in the filmstrip. */
const settled = () => within(dialog()).findByRole('button', { name: 'Photo 5 of 5', hidden: true });

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async (url) => {
    const q = new URL(url, 'http://x').searchParams;
    if (q.get('set') === SET_A && q.get('cursor') === 'c1') return Response.json({ data: { setId: SET_A, photos: [photo(4), photo(5)], next: null } });
    return Response.json({ error: 'Not found', errorCode: 'NOT_FOUND' }, { status: 404 });
  });
  resetPreviewToken();
});

afterEach(() => {
  removeView?.();
  removeView = null;
  fetchMock.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the lightbox', () => {
  it('a grid photo opens it in the lightbox palette: the hash pushed, the display copy over its thumbnail', async () => {
    mountAt();
    const before = window.history.length;
    fireEvent.click(screen.getByRole('button', { name: 'Photo 2 of 5' }));
    expect(window.location.hash).toBe(`#p=${idOf(2)}`);
    expect(window.history.length).toBe(before + 1);
    expect(dialog()).toHaveAttribute('data-gallery-theme', 'lightbox');
    expect(counter()).toHaveTextContent('2 of 5');
    const img = within(dialog()).getByRole('img', { name: 'Photo 2 of 5' });
    expect(img).toHaveAttribute('src', displayOf(2));
    // Hidden until it loads: the thumbnail shows meanwhile.
    expect(img).toHaveClass('opacity-0');
    const [id, , , , rev, ext] = photo(2);
    expect(dialog().querySelector(`img[src="${MEDIA}/${thumbKey(GALLERY_ID, id, rev, ext)}"]`)).not.toBeNull();
    fireEvent.load(img);
    expect(img).toHaveClass('opacity-100');
    await settled();
  });

  it('←/→ move by replacing the hash (Back does not step through photos); no Previous on the first', async () => {
    mountAt();
    fireEvent.click(screen.getByRole('button', { name: 'Photo 1 of 5' }));
    expect(within(dialog()).queryByRole('button', { name: 'Previous photo' })).toBeNull();
    const length = window.history.length;
    fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
    expect(window.location.hash).toBe(`#p=${idOf(2)}`);
    expect(counter()).toHaveTextContent('2 of 5');
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Previous photo' }));
    expect(counter()).toHaveTextContent('1 of 5');
    fireEvent.keyDown(dialog(), { key: 'ArrowLeft' });
    expect(counter()).toHaveTextContent('1 of 5');
    expect(window.history.length).toBe(length);
    await settled();
  });

  it('near the end of what is loaded it asks for the next page; Next past the last moves on when it arrives', async () => {
    mountAt();
    fireEvent.click(screen.getByRole('button', { name: 'Photo 3 of 5' }));
    expect(urls()).toEqual([`${SLUG_PATH}/data?set=${SET_A}&cursor=c1`]);
    fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
    await waitFor(() => expect(counter()).toHaveTextContent('4 of 5'));
    expect(window.location.hash).toBe(`#p=${idOf(4)}`);
    fireEvent.keyDown(dialog(), { key: 'ArrowRight' });
    expect(counter()).toHaveTextContent('5 of 5');
    expect(within(dialog()).queryByRole('button', { name: 'Next photo' })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a swipe left is Next, right is Previous; a short or vertical one is nothing', async () => {
    mountAt();
    fireEvent.click(screen.getByRole('button', { name: 'Photo 2 of 5' }));
    const stage = screen.getByTestId('lightbox-stage');
    const swipe = (dx: number, dy = 0) => {
      fireEvent.pointerDown(stage, { pointerId: 1, clientX: 300, clientY: 300 });
      fireEvent.pointerUp(stage, { pointerId: 1, clientX: 300 + dx, clientY: 300 + dy });
    };
    swipe(-120);
    expect(counter()).toHaveTextContent('3 of 5');
    swipe(140);
    expect(counter()).toHaveTextContent('2 of 5');
    swipe(-20);
    swipe(-80, 160);
    expect(counter()).toHaveTextContent('2 of 5');
    await settled();
  });

  it('preloads the neighbours’ display copies', async () => {
    const preloaded: string[] = [];
    vi.stubGlobal(
      'Image',
      class {
        set src(value: string) {
          preloaded.push(value);
        }
      },
    );
    mountAt();
    fireEvent.click(screen.getByRole('button', { name: 'Photo 2 of 5' }));
    expect(preloaded).toEqual([displayOf(3), displayOf(1)]);
    await settled();
  });

  it('the filmstrip marks the current photo and jumps to another', async () => {
    mountAt();
    fireEvent.click(screen.getByRole('button', { name: 'Photo 1 of 5' }));
    const strip = within(dialog()).getByRole('list', { name: 'Filmstrip' });
    await within(strip).findByRole('button', { name: 'Photo 5 of 5', hidden: true });
    expect(within(strip).getByRole('button', { name: 'Photo 1 of 5', hidden: true })).toHaveAttribute('aria-current', 'true');
    fireEvent.click(within(strip).getByRole('button', { name: 'Photo 4 of 5', hidden: true }));
    expect(counter()).toHaveTextContent('4 of 5');
    expect(within(strip).getByRole('button', { name: 'Photo 4 of 5', hidden: true })).toHaveAttribute('aria-current', 'true');
  });

  it('Close goes Back: the entry the grid pushed is left, the hash is gone', async () => {
    mountAt();
    fireEvent.click(screen.getByRole('button', { name: 'Photo 2 of 5' }));
    await settled();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { hidden: true })).toBeNull());
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe(SLUG_PATH);
  });

  it('Back (and Esc, the dialog’s own close) closes it', async () => {
    mountAt();
    fireEvent.click(screen.getByRole('button', { name: 'Photo 2 of 5' }));
    await settled();
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { hidden: true })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Photo 3 of 5' }));
    act(() => (dialog() as HTMLDialogElement).close());
    await waitFor(() => expect(screen.queryByRole('dialog', { hidden: true })).toBeNull());
    expect(window.location.hash).toBe('');
  });

  it('a link to a photo opens it; Close then drops the hash in place (no Back out of the gallery)', async () => {
    mountAt(`#p=${idOf(2)}`);
    expect(counter()).toHaveTextContent('2 of 5');
    await settled();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
    expect(window.location.pathname).toBe(SLUG_PATH);
    expect(window.location.hash).toBe('');
  });

  it('a link to a photo on a later page loads that page and opens it', async () => {
    mountAt(`#p=${idOf(5)}`);
    await waitFor(() => expect(counter()).toHaveTextContent('5 of 5'));
    expect(urls()).toEqual([`${SLUG_PATH}/data?set=${SET_A}&cursor=c1`]);
  });

  it('an unknown photo in a link: the set is searched, then the hash is dropped', async () => {
    mountAt('#p=00000000-0000-4000-8000-00000000dead');
    await waitFor(() => expect(window.location.hash).toBe(''));
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
    expect(urls()).toEqual([`${SLUG_PATH}/data?set=${SET_A}&cursor=c1`]);
  });

  it.each([
    ['selection', true],
    ['sharing', false],
  ] as const)('the right-click deterrent in the lightbox on a %s gallery: %s', (purpose, cancelled) => {
    window.history.replaceState(null, '', SLUG_PATH);
    removeView = injectView(pageView({ purpose, protect: purpose === 'selection' }));
    render(<GalleryApp />);
    fireEvent.click(screen.getByRole('button', { name: 'Photo 1 of 5' }));
    const img = within(dialog()).getByRole('img', { name: 'Photo 1 of 5' });
    expect(fireEvent.contextMenu(img)).toBe(!cancelled);
  });
});
