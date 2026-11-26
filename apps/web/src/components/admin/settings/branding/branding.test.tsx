import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BRANDING_DEFAULTS, type Branding } from '@/lib/settings/parseBrandingInput';

import { BrandingSection } from './BrandingSection';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/settings/branding' }));
// next/font runs only in Next's compiler: the classes are irrelevant to these tests.
vi.mock('@/app/galleryFonts', () => ({ GALLERY_FONT_CLASSES: '' }));
const put = vi.hoisted(() => vi.fn());
vi.mock('@/lib/images/upload', () => ({ putToSignedUrl: put }));
vi.mock('@/lib/images/imageSize', () => ({ readImageSize: async () => ({ w: 600, h: 200 }) }));

type Reply = { status: number; body: unknown };
let replies: Reply[];
let fetchMock: ReturnType<typeof vi.fn>;
const lastCall = () => fetchMock.mock.calls.at(-1) as [string, RequestInit];

beforeEach(() => {
  replies = [];
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const r = replies.shift() ?? { status: 200, body: { data: JSON.parse(String(init?.body ?? '{}')) } };
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
  vi.stubGlobal('fetch', fetchMock);
  router.refresh.mockReset();
  put.mockReset();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:logo', revokeObjectURL: () => {} }));
});
afterEach(() => vi.unstubAllGlobals());

const mount = (initial: Branding = BRANDING_DEFAULTS, extra: { logoUrls?: { light: string | null; dark: string | null }; canUseLogo?: boolean } = {}) =>
  render(<BrandingSection initial={initial} studioName="Northlight" logoUrls={extra.logoUrls ?? { light: null, dark: null }} canUseLogo={extra.canUseLogo ?? true} />);
const LOGO_KEY = 'branding/logos/0b6f4a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.png';
const SAVED_LOGO = { key: LOGO_KEY, width: 600, height: 200, contentType: 'image/png' } as const;

describe('Settings → Branding', () => {
  it('starts from the saved branding; Save PATCHes all four choices and refreshes', async () => {
    const user = userEvent.setup();
    mount();
    expect(screen.getByRole('radio', { name: 'Pine' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Plum' }));
    await user.click(screen.getByRole('radio', { name: 'Dark' }));
    await user.click(screen.getByRole('radio', { name: /^Modern/ }));
    await user.click(screen.getByRole('radio', { name: /^Square/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved. New galleries start with this look.')).toBeInTheDocument();
    const [url, init] = lastCall();
    expect(url).toBe('/api/admin/settings/branding');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ accent: 'plum', theme: 'dark', font: 'modern', grid: 'square', logo: { light: null, dark: null } });
    expect(router.refresh).toHaveBeenCalled();
  });

  it('the preview paints a light and a dark miniature with the real gallery attributes', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await user.click(screen.getByRole('radio', { name: 'Navy' }));
    const roots = Array.from(container.querySelectorAll('[data-gallery-root]'));
    expect(roots.map((r) => r.getAttribute('data-gallery-theme'))).toEqual(['light', 'dark']);
    expect(roots.every((r) => r.getAttribute('data-gallery-accent') === 'navy' && r.getAttribute('data-gallery-font') === 'classic')).toBe(true);
    expect(within(screen.getByRole('complementary', { name: 'Preview' })).getAllByText('Northlight')).toHaveLength(2);
  });

  it('a Cyrillic sample title marks the pairings without Cyrillic', async () => {
    const user = userEvent.setup();
    mount();
    expect(screen.queryByText(/No Cyrillic/)).toBeNull();
    const title = screen.getByLabelText('Sample title');
    await user.clear(title);
    await user.type(title, 'Мария');
    // Editorial (Instrument Serif) and Modern (Space Grotesk) have no Cyrillic; Classic and Quiet do.
    expect(screen.getAllByText(/No Cyrillic/)).toHaveLength(2);
    expect(screen.getAllByText('Мария').length).toBeGreaterThan(4);
  });

  it.each([
    ['pine', true],
    ['ochre', false],
  ])('%s: the lightened-on-dark note shows %s', (accent, shown) => {
    mount({ ...BRANDING_DEFAULTS, accent: accent as Branding['accent'] });
    expect(screen.queryByText(/shown a little lighter/) !== null).toBe(shown);
  });

  it('a field error from the server shows on its card', async () => {
    const user = userEvent.setup();
    replies.push({ status: 400, body: { error: 'Invalid', errorCode: 'INVALID_PARAMS', details: { field: 'font', message: 'Choose one of the typography pairings.' } } });
    mount();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const card = screen.getByRole('region', { name: 'Gallery typography' });
    expect(await within(card).findByText('Choose one of the typography pairings.')).toBeInTheDocument();
    await waitFor(() => expect(router.refresh).not.toHaveBeenCalled());
  });

  describe('the logo (T4.8)', () => {
    it('a chosen file is minted, PUT, and saved with the form', async () => {
      const user = userEvent.setup();
      replies.push({ status: 200, body: { data: { key: LOGO_KEY, upload: { url: 'https://upload.example/x', method: 'PUT', headers: {} } } } });
      put.mockResolvedValue(undefined);
      mount();
      const file = new File([new Uint8Array(10)], 'logo.png', { type: 'image/png' });
      await user.upload(screen.getByLabelText('For light backgrounds'), file);
      expect(await screen.findByText('Uploaded. Save to use it.')).toBeInTheDocument();
      const [mintUrl, mintInit] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(mintUrl).toBe('/api/admin/settings/branding/logo/upload');
      expect(JSON.parse(String(mintInit.body))).toEqual({ contentType: 'image/png', size: 10 });
      expect(put).toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Saved. New galleries start with this look.');
      expect(JSON.parse(String(lastCall()[1].body)).logo).toEqual({ light: SAVED_LOGO, dark: null });
    });

    it('a file of another type is refused before anything is minted', async () => {
      const user = userEvent.setup({ applyAccept: false });
      mount();
      await user.upload(screen.getByLabelText('For dark backgrounds'), new File(['x'], 'logo.svg', { type: 'image/svg+xml' }));
      expect(screen.getByText('Choose a PNG or WebP image.')).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('a saved logo shows in its field and the preview; Remove clears it on Save', async () => {
      const user = userEvent.setup();
      mount({ ...BRANDING_DEFAULTS, logo: { light: SAVED_LOGO, dark: null } }, { logoUrls: { light: 'https://media.example/logo.png', dark: null } });
      expect(screen.getByRole('img', { name: 'Your logo on a light background' })).toHaveAttribute('src', 'https://media.example/logo.png');
      // One logo is used on both backgrounds: both miniatures show it.
      expect(screen.getAllByRole('img', { name: 'Northlight' })).toHaveLength(2);
      await user.click(screen.getByRole('button', { name: 'Remove' }));
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Saved. New galleries start with this look.');
      expect(JSON.parse(String(lastCall()[1].body)).logo).toEqual({ light: null, dark: null });
    });

    it('without the public media domain the pickers are disabled and the card says why', () => {
      mount(BRANDING_DEFAULTS, { canUseLogo: false });
      expect(screen.getByText(/A logo needs the public media domain/)).toBeInTheDocument();
      expect(screen.getByLabelText('For light backgrounds')).toBeDisabled();
    });
  });
});
