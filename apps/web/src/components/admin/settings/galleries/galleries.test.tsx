import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GALLERY_DEFAULTS, type GalleryDefaults } from '@/lib/settings/parseGalleryDefaultsInput';
import { BUILTIN_PRESETS, EMPTY_PRESET } from '@/lib/settings/presets';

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

const OWN = { id: '00000000-0000-4000-8000-000000000001', name: 'Sofia weddings', builtin: false, settings: { ...EMPTY_PRESET, grid: 'square' as const } };
const PRESETS = [...BUILTIN_PRESETS, OWN];
const mount = (initial: GalleryDefaults = GALLERY_DEFAULTS, hasWatermark = true) => render(<GalleriesSection initial={initial} hasWatermark={hasWatermark} presets={PRESETS} />);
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

  it('protected delivery is offered with its cost and its one-minute revocation, and saved (D6.22)', async () => {
    const user = userEvent.setup();
    mount();
    const delivery = card('Image delivery');
    expect(within(delivery).getByRole('radio', { name: /Public links/ })).toBeChecked();
    expect(within(delivery).getByText(/about 2 Worker requests/)).toBeInTheDocument();
    expect(within(delivery).getByText(/within a minute/)).toBeInTheDocument();
    await user.click(within(delivery).getByRole('radio', { name: /Protected/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(lastBody().delivery).toBe('protected');
  });

  it('what visitors are asked: the studio default for new galleries, saved with the rest (p07 D7.23)', async () => {
    const user = userEvent.setup();
    mount();
    const asked = card('Ask visitors who they are');
    expect(within(asked).getByRole('radio', { name: /Their name/ })).toBeChecked();
    await user.click(within(asked).getByRole('radio', { name: /^Nothing/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(lastBody().identify).toBe('none');
  });

  describe('Presets (T4.9)', () => {
    const presets = () => within(card('Presets'));

    it('lists the built-ins (marked, no actions) and the studio’s own with a summary, rename and delete', () => {
      mount();
      expect(presets().getAllByText('Built-in')).toHaveLength(BUILTIN_PRESETS.length);
      expect(presets().getByText('Selection · Link · Watermarked · Justified · Filename order')).toBeInTheDocument();
      expect(presets().queryByRole('button', { name: 'Delete Wedding' })).toBeNull();
      expect(presets().getByRole('button', { name: 'Rename Sofia weddings' })).toBeInTheDocument();
      expect(presets().getByText('Square')).toBeInTheDocument();
    });

    it('"Save as preset" posts the screen’s choices, never a password or a watermark image', async () => {
      const user = userEvent.setup();
      mount();
      await user.click(screen.getByRole('radio', { name: /^Sharing/ }));
      await user.type(presets().getByLabelText('Save these defaults as a preset'), 'Events');
      await user.click(presets().getByRole('button', { name: 'Save as preset' }));
      expect(await presets().findByText('Saved “Events”.')).toBeInTheDocument();
      const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
      expect(url).toBe('/api/admin/presets');
      expect(JSON.parse(String(init.body))).toEqual({
        name: 'Events',
        settings: { ...EMPTY_PRESET, purpose: 'sharing', access: 'link', display: GALLERY_DEFAULTS.display.sharing, thumb: GALLERY_DEFAULTS.thumb, watermark: true },
      });
    });

    it('delete asks once more before it deletes', async () => {
      const user = userEvent.setup();
      mount();
      await user.click(presets().getByRole('button', { name: 'Delete Sofia weddings' }));
      expect(fetchMock).not.toHaveBeenCalled();
      await user.click(presets().getByRole('button', { name: 'Confirm: delete Sofia weddings' }));
      const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
      expect([url, init.method]).toEqual([`/api/admin/presets/${OWN.id}`, 'DELETE']);
    });

    it('rename sends the new name', async () => {
      const user = userEvent.setup();
      mount();
      await user.click(presets().getByRole('button', { name: 'Rename Sofia weddings' }));
      const field = presets().getByLabelText('Name');
      await user.clear(field);
      await user.type(field, 'Plovdiv weddings');
      await user.click(presets().getByRole('button', { name: 'Save' }));
      const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
      expect([url, init.method, JSON.parse(String(init.body))]).toEqual([`/api/admin/presets/${OWN.id}`, 'PATCH', { name: 'Plovdiv weddings' }]);
    });
  });

  it('downloads per purpose (plan p09 D9.11): each purpose offers its own three modes, saved with the rest', async () => {
    const user = userEvent.setup();
    mount();
    const downloads = card('Downloads');
    const selection = within(downloads).getByRole('radiogroup', { name: 'Downloads in selection galleries' });
    const sharing = within(downloads).getByRole('radiogroup', { name: 'Downloads in sharing galleries' });
    expect(within(selection).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Off', 'Web size', 'After delivery']);
    expect(within(sharing).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Off', 'Web size', 'Full resolution']);
    await user.click(within(selection).getByRole('radio', { name: 'After delivery' }));
    await user.click(within(sharing).getByRole('radio', { name: 'Web size' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved. New galleries start with these settings.')).toBeInTheDocument();
    expect(lastBody().downloads).toEqual({ selection: 'after', sharing: 'web' });
  });
});
