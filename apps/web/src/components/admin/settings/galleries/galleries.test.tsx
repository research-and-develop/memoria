import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GALLERY_DEFAULTS, type GalleryDefaults } from '@/lib/settings/parseGalleryDefaultsInput';

import { GalleriesSection } from './GalleriesSection';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/settings/galleries' }));

let fetchMock: ReturnType<typeof vi.fn>;
const lastBody = () => JSON.parse(String((fetchMock.mock.calls.at(-1) as [string, RequestInit])[1].body)) as GalleryDefaults;

beforeEach(() => {
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify({ data: JSON.parse(String(init?.body ?? '{}')) }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  router.refresh.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const mount = (initial: GalleryDefaults = GALLERY_DEFAULTS, hasWatermark = true) => render(<GalleriesSection initial={initial} hasWatermark={hasWatermark} />);
const card = (name: string) => screen.getByRole('region', { name });

describe('Settings → Galleries', () => {
  it('saves purpose, sizes, watermarking and access as one object', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('radio', { name: /^Sharing/ }));
    const sharing = within(card('Generated sizes')).getByRole('group', { name: /Sharing photos/ });
    const longEdge = within(sharing).getByLabelText(/Long edge/);
    await user.clear(longEdge);
    await user.type(longEdge, '2560');
    await user.click(screen.getByRole('switch', { name: /Watermark selection galleries/ }));
    await user.click(screen.getByRole('radio', { name: 'Password' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved. New galleries start with these settings.')).toBeInTheDocument();
    expect(lastBody()).toEqual({
      ...GALLERY_DEFAULTS,
      purpose: 'sharing',
      display: { ...GALLERY_DEFAULTS.display, sharing: { longEdge: 2560, quality: 82 } },
      watermarkSelection: false,
      access: 'password',
    });
    expect(router.refresh).toHaveBeenCalled();
  });

  it('an empty size is refused on its fieldset before any request (it would save the default)', async () => {
    const user = userEvent.setup();
    mount();
    const thumbs = within(card('Generated sizes')).getByRole('group', { name: /Thumbnails/ });
    await user.clear(within(thumbs).getByLabelText(/Quality/));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(within(thumbs).getByText('Enter both numbers for thumbnails.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('without a watermark the toggle is off and disabled, links to Watermarks, and keeps the saved choice', async () => {
    const user = userEvent.setup();
    mount({ ...GALLERY_DEFAULTS, watermarkSelection: true }, false);
    const toggle = screen.getByRole('switch', { name: /Watermark selection galleries/ });
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Set up a watermark' })).toHaveAttribute('href', '/admin/settings/watermarks');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(lastBody().watermarkSelection).toBe(true);
  });

  it('protected delivery is described as coming later, not offered', () => {
    mount();
    const delivery = card('Image delivery');
    expect(within(delivery).queryByRole('radio')).toBeNull();
    expect(within(delivery).getByText(/coming later/)).toBeInTheDocument();
  });
});
