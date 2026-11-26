import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BRANDING_DEFAULTS, type Branding } from '@/lib/settings/parseBrandingInput';

import { BrandingSection } from './BrandingSection';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/settings/branding' }));
// next/font runs only in Next's compiler: the classes are irrelevant to these tests.
vi.mock('@/app/galleryFonts', () => ({ GALLERY_FONT_CLASSES: '' }));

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
});
afterEach(() => vi.unstubAllGlobals());

const mount = (initial: Branding = BRANDING_DEFAULTS) => render(<BrandingSection initial={initial} studioName="Northlight" />);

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
    expect(JSON.parse(String(init.body))).toEqual({ accent: 'plum', theme: 'dark', font: 'modern', grid: 'square' });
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
});
