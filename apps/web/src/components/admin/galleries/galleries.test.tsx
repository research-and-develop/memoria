import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BRANDING_DEFAULTS } from '@/lib/settings/parseBrandingInput';
import { GALLERY_DEFAULTS } from '@/lib/settings/parseGalleryDefaultsInput';
import { BUILTIN_PRESETS, EMPTY_PRESET } from '@/lib/settings/presets';

import { GalleriesList } from './GalleriesList';
import { DRAFT_KEY, DRAFT_SAVE_DELAY_MS } from './newGalleryDraft';
import { NewGalleryForm } from './NewGalleryForm';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/galleries/new' }));
vi.mock('@/app/galleryFonts', () => ({ GALLERY_FONT_CLASSES: '' }));

type Reply = { status: number; body: unknown };
let replies: Reply[];
let fetchMock: ReturnType<typeof vi.fn>;
const lastBody = () => JSON.parse(String((fetchMock.mock.calls.at(-1) as [string, RequestInit])[1].body)) as Record<string, unknown>;

beforeEach(() => {
  replies = [];
  fetchMock = vi.fn(async () => {
    const r = replies.shift() ?? { status: 200, body: { data: {} } };
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
  vi.stubGlobal('fetch', fetchMock);
  router.push.mockReset();
  localStorage.clear(); // the New gallery draft (T5.13)
});
afterEach(() => vi.unstubAllGlobals());

const OWN = { id: '00000000-0000-4000-8000-000000000001', name: 'Sofia weddings', builtin: false, settings: { ...EMPTY_PRESET, accent: 'plum', welcome: 'Hello!' } };
const renderForm = (watermark: 'none' | 'text' = 'text', presets = [...BUILTIN_PRESETS, OWN]) =>
  render(<NewGalleryForm defaults={GALLERY_DEFAULTS} branding={BRANDING_DEFAULTS} watermark={{ kind: watermark, label: 'Your text watermark' }} presets={presets} />);

describe('NewGalleryForm', () => {
  it('starts from the defaults and previews the address with the random part greyed', async () => {
    renderForm();
    expect(screen.getByRole('radio', { name: /Selection/ })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Watermark the previews' })).toBeChecked();
    await userEvent.type(screen.getByLabelText('Gallery name'), 'Мария и Иван');
    expect(screen.getByLabelText('Gallery address')).toHaveValue('mariya-i-ivan');
    expect(screen.getByText('/g/mariya-i-ivan')).toBeInTheDocument();
    expect(screen.getByText('-xxxxxxxxxx')).toBeInTheDocument();
  });

  it('switching to sharing turns the watermark off; without a studio watermark it cannot be turned on', async () => {
    renderForm();
    await userEvent.click(screen.getByRole('radio', { name: /Sharing/ }));
    expect(screen.getByRole('switch', { name: 'Watermark the previews' })).not.toBeChecked();
    renderForm('none');
    expect(screen.getAllByRole('switch', { name: 'Watermark the previews' })[1]).toBeDisabled();
  });

  it('Generate fills a password; create sends the form and opens the gallery', async () => {
    renderForm();
    await userEvent.type(screen.getByLabelText('Gallery name'), 'Maria & Jonas');
    await userEvent.click(screen.getByRole('radio', { name: 'Password' }));
    await userEvent.click(screen.getByRole('button', { name: 'Generate' }));
    expect(String((screen.getByLabelText('Password') as HTMLInputElement).value)).toMatch(/^[a-z]+-[a-z]+-\d{2}$/);
    replies.push({ status: 201, body: { data: { id: 'g1', slug: 'maria-jonas-abcdefghij' } } });
    await userEvent.click(screen.getByRole('button', { name: 'Create gallery' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/admin/galleries/g1'));
    expect(lastBody()).toMatchObject({ title: 'Maria & Jonas', purpose: 'selection', access: 'password', watermark: true, display: GALLERY_DEFAULTS.display.selection, delivery: 'public' });
  });

  it('image delivery starts from the studio default and is sent as chosen; the protected option states its cost (D6.22)', async () => {
    render(<NewGalleryForm defaults={{ ...GALLERY_DEFAULTS, delivery: 'protected' }} branding={BRANDING_DEFAULTS} watermark={{ kind: 'text', label: 'Your text watermark' }} presets={[]} />);
    expect(screen.getByRole('radio', { name: /^Protected/ })).toBeChecked();
    expect(screen.getByText(/about 2 Worker requests/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Gallery name'), 'Party');
    await userEvent.click(screen.getByRole('radio', { name: /^Public links/ }));
    replies.push({ status: 201, body: { data: { id: 'g1', slug: 'party-abcdefghij' } } });
    await userEvent.click(screen.getByRole('button', { name: 'Create gallery' }));
    await waitFor(() => expect(lastBody()).toMatchObject({ title: 'Party', delivery: 'public' }));
  });

  it('shows a field error from the server next to its field', async () => {
    renderForm();
    await userEvent.type(screen.getByLabelText('Gallery name'), 'A');
    await userEvent.type(screen.getByLabelText('Client email'), 'nope');
    replies.push({ status: 400, body: { error: 'Invalid parameters', errorCode: 'INVALID_PARAMS', details: { field: 'clientEmail', message: 'Enter a valid email address.' } } });
    await userEvent.click(screen.getByRole('button', { name: 'Create gallery' }));
    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('NewGalleryForm: client proofing (p07 T7.8)', () => {
  const create = async () => {
    replies.push({ status: 201, body: { data: { id: 'g1', slug: 's-abcdefghij' } } });
    await userEvent.click(screen.getByRole('button', { name: 'Create gallery' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
  };

  it('untouched, proofing follows the purpose (null) and asks the studio default; the fields are sent', async () => {
    render(<NewGalleryForm defaults={{ ...GALLERY_DEFAULTS, identify: 'either' }} branding={BRANDING_DEFAULTS} watermark={{ kind: 'text', label: 'W' }} presets={[]} />);
    expect(screen.getByRole('switch', { name: 'Let your client choose favourites' })).toBeChecked();
    expect(screen.getByText('On for selection galleries unless you change it.')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Name or email/ })).toBeChecked();
    await userEvent.type(screen.getByLabelText('Gallery name'), 'Shoot');
    await userEvent.type(screen.getByLabelText('Photos included'), '4x0');
    expect(screen.getByLabelText('Photos included')).toHaveValue('40');
    await userEvent.click(screen.getByRole('switch', { name: 'Show filenames' }));
    await userEvent.click(screen.getByRole('radio', { name: /^Nothing/ }));
    await create();
    expect(lastBody()).toMatchObject({ proofing: { enabled: null, included: 40, filenames: true, notes: true, retouch: true }, identify: 'none' });
  });

  it('a sharing gallery starts with proofing off and hides its fields; switched on, it is sent as true', async () => {
    renderForm();
    await userEvent.type(screen.getByLabelText('Gallery name'), 'Final');
    await userEvent.click(screen.getByRole('radio', { name: /Sharing/ }));
    const toggle = screen.getByRole('switch', { name: 'Let your client choose favourites' });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByLabelText('Photos included')).toBeNull();
    await userEvent.click(toggle);
    expect(screen.getByLabelText('Photos included')).toHaveValue('');
    await create();
    expect(lastBody()).toMatchObject({ purpose: 'sharing', proofing: { enabled: true, included: null, filenames: false }, identify: 'name' });
  });

  it('a server error on the number included shows next to it', async () => {
    renderForm();
    await userEvent.type(screen.getByLabelText('Gallery name'), 'A');
    await userEvent.type(screen.getByLabelText('Photos included'), '9999');
    replies.push({ status: 400, body: { error: 'x', errorCode: 'INVALID_PARAMS', details: { field: 'proofing.included', message: 'Enter a number of photos from 1 to 5000, or leave it blank.' } } });
    await userEvent.click(screen.getByRole('button', { name: 'Create gallery' }));
    expect(await screen.findByText('Enter a number of photos from 1 to 5000, or leave it blank.')).toBeInTheDocument();
  });

  it('the draft keeps the proofing fields', async () => {
    renderForm();
    await userEvent.type(screen.getByLabelText('Photos included'), '30');
    await userEvent.click(screen.getByRole('radio', { name: /Their email/ }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}').fields).toMatchObject({ included: '30', identify: 'email', proofingEnabled: null }));
  });
});

describe('NewGalleryForm: Start from a preset (T5.10)', () => {
  it('a built-in lays its choices over the defaults; title and client stay as typed; a password preset asks for one', async () => {
    renderForm();
    await userEvent.type(screen.getByLabelText('Gallery name'), 'Maria & Jonas');
    await userEvent.type(screen.getByLabelText('Client name'), 'Maria');
    await userEvent.selectOptions(screen.getByLabelText('Preset'), 'builtin:commercial');
    expect(screen.getByText('Sharing · Password · No watermark · Light · Square')).toBeInTheDocument();
    expect(screen.getByLabelText('Gallery name')).toHaveValue('Maria & Jonas');
    expect(screen.getByLabelText('Client name')).toHaveValue('Maria');
    expect(screen.getByRole('radio', { name: 'Password' })).toBeChecked();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    replies.push({ status: 201, body: { data: { id: 'g1', slug: 'maria-jonas-abcdefghij' } } });
    await userEvent.type(screen.getByLabelText('Password'), 'river-stone-42');
    await userEvent.click(screen.getByRole('button', { name: 'Create gallery' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(lastBody()).toMatchObject({ purpose: 'sharing', access: 'password', password: 'river-stone-42', watermark: false, theme: 'light', grid: 'square', display: GALLERY_DEFAULTS.display.sharing });
  });

  it('the studio’s own preset carries its look and welcome note; Your defaults resets them', async () => {
    renderForm();
    await userEvent.selectOptions(screen.getByLabelText('Preset'), OWN.id);
    expect(screen.getByRole('radio', { name: 'Plum' })).toBeChecked();
    expect(screen.getByText(/This preset adds a welcome note/)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Preset'), '');
    expect(screen.getByRole('radio', { name: 'Pine' })).toBeChecked();
    expect(screen.queryByText(/This preset adds a welcome note/)).toBeNull();
  });

  it('no presets → no Start from card', () => {
    renderForm('text', []);
    expect(screen.queryByLabelText('Preset')).toBeNull();
  });
});

describe('NewGalleryForm: the draft (T5.13)', () => {
  const saved = () => JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as { fields: Record<string, unknown> } | null;

  it('an untouched form saves nothing; typing saves a draft without the password', async () => {
    renderForm();
    await new Promise((r) => setTimeout(r, DRAFT_SAVE_DELAY_MS + 50));
    expect(saved()).toBeNull();
    await userEvent.type(screen.getByLabelText('Gallery name'), 'Maria & Jonas');
    await userEvent.click(screen.getByRole('radio', { name: 'Password' }));
    await userEvent.type(screen.getByLabelText('Password'), 'river-stone-42');
    await waitFor(() => expect(saved()?.fields).toMatchObject({ title: 'Maria & Jonas', access: 'password' }));
    expect(localStorage.getItem(DRAFT_KEY)).not.toContain('river-stone-42');
  });

  it('a saved draft is offered; Restore fills the form and says the password was not kept', async () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 1, savedAt: Date.now() - 60_000, fields: { title: 'Maria & Jonas', clientName: 'Maria', access: 'password', presetId: OWN.id, accent: 'plum', purpose: 'sharing', watermarkOn: true } }));
    renderForm();
    expect(await screen.findByText(/You have an unsaved gallery “Maria & Jonas” from/)).toHaveTextContent('Its password was not saved.');
    expect(screen.getByLabelText('Gallery name')).toHaveValue(''); // never restored unasked
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(screen.getByLabelText('Gallery name')).toHaveValue('Maria & Jonas');
    expect(screen.getByLabelText('Client name')).toHaveValue('Maria');
    expect(screen.getByRole('radio', { name: 'Password' })).toBeChecked();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Preset')).toHaveValue(OWN.id);
    expect(screen.getByRole('radio', { name: 'Plum' })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Sharing/ })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Watermark the previews' })).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull();
  });

  it('a restored draft keeps Protected delivery (never silently public); typing a choice saves it (D6.22)', async () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 1, savedAt: Date.now() - 60_000, fields: { title: 'Party', delivery: 'protected' } }));
    renderForm();
    expect(screen.getByRole('radio', { name: /^Public links/ })).toBeChecked();
    await userEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(screen.getByRole('radio', { name: /^Protected/ })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: /^Public links/ }));
    await waitFor(() => expect(saved()?.fields).toMatchObject({ title: 'Party', delivery: 'public' }));
  });

  it('a restored watermark stays off without a studio watermark, and an unknown preset falls back to the defaults', async () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 1, savedAt: Date.now(), fields: { title: 'A', presetId: 'gone', watermarkOn: true } }));
    renderForm('none');
    await userEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(screen.getByLabelText('Preset')).toHaveValue('');
    expect(screen.getByRole('switch', { name: 'Watermark the previews' })).not.toBeChecked();
  });

  it('Discard forgets it; typing instead replaces it', async () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 1, savedAt: Date.now(), fields: { title: 'Old one' } }));
    const { unmount } = renderForm();
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(screen.queryByText(/unsaved gallery/)).toBeNull();
    unmount();

    localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 1, savedAt: Date.now(), fields: { title: 'Old one' } }));
    renderForm();
    await screen.findByText(/unsaved gallery “Old one”/);
    await userEvent.type(screen.getByLabelText('Gallery name'), 'New one');
    expect(screen.queryByText(/unsaved gallery/)).toBeNull();
    await waitFor(() => expect(saved()?.fields.title).toBe('New one'));
  });

  it('Create clears the draft, and a save still pending does not bring it back', async () => {
    renderForm();
    await userEvent.type(screen.getByLabelText('Gallery name'), 'Maria & Jonas');
    await waitFor(() => expect(saved()).not.toBeNull());
    await userEvent.type(screen.getByLabelText('Client name'), 'M'); // a save is pending
    replies.push({ status: 201, body: { data: { id: 'g1', slug: 'maria-jonas-abcdefghij' } } });
    await userEvent.click(screen.getByRole('button', { name: 'Create gallery' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/admin/galleries/g1'));
    await new Promise((r) => setTimeout(r, DRAFT_SAVE_DELAY_MS + 50));
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('a failed create keeps the draft', async () => {
    renderForm();
    await userEvent.type(screen.getByLabelText('Gallery name'), 'A');
    replies.push({ status: 500, body: { error: 'Internal error', errorCode: 'INTERNAL' } });
    await userEvent.click(screen.getByRole('button', { name: 'Create gallery' }));
    await waitFor(() => expect(saved()?.fields.title).toBe('A'));
  });

  it('blocked storage: the form works without a draft', async () => {
    const own = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => {
        throw new Error('SecurityError');
      },
    });
    try {
      renderForm();
      await userEvent.type(screen.getByLabelText('Gallery name'), 'A');
      replies.push({ status: 201, body: { data: { id: 'g1', slug: 'a-abcdefghij' } } });
      await userEvent.click(screen.getByRole('button', { name: 'Create gallery' }));
      await waitFor(() => expect(router.push).toHaveBeenCalledWith('/admin/galleries/g1'));
    } finally {
      if (own) Object.defineProperty(window, 'localStorage', own);
      else delete (window as { localStorage?: Storage }).localStorage;
    }
  });
});

describe('GalleriesList', () => {
  it('shows the empty state with a call to action', async () => {
    replies.push({ status: 200, body: { data: [], next: null } });
    render(<GalleriesList />);
    expect(await screen.findByText('No galleries yet')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'New gallery' })[0]).toHaveAttribute('href', '/admin/galleries/new');
  });

  it('lists cards with their status and pages with Load more', async () => {
    const card = (id: string, title: string, status: 'draft' | 'published') => ({
      id,
      slug: `${id}-abcdefghij`,
      title,
      status,
      purpose: 'selection',
      photoCount: 3,
      shootDate: null,
      createdAt: '2026-11-19T10:00:00.000Z',
      deletedAt: null,
      coverUrl: null,
    });
    replies.push({ status: 200, body: { data: [card('a', 'First', 'published')], next: '2026-11-19T10:00:00.000Z|a' } });
    render(<GalleriesList />);
    expect(await screen.findByRole('link', { name: /First.*Live/ })).toHaveAttribute('href', '/admin/galleries/a');
    replies.push({ status: 200, body: { data: [card('b', 'Second', 'draft')], next: null } });
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('link', { name: /Second.*Draft/ })).toBeInTheDocument();
    expect(String(fetchMock.mock.calls.at(-1)![0])).toContain('cursor=');
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('Deleted: a card shows when it goes for good; Restore takes it off the list', async () => {
    replies.push({ status: 200, body: { data: [], next: null } });
    render(<GalleriesList />);
    await screen.findByText('No galleries yet');
    const gone = {
      id: 'd1',
      slug: 'd1-abcdefghij',
      title: 'Old shoot',
      status: 'draft',
      purpose: 'sharing',
      photoCount: 2,
      shootDate: null,
      createdAt: '2026-11-01T10:00:00.000Z',
      deletedAt: '2026-11-18T10:00:00.000Z',
      purgeAt: '2026-11-25T10:00:00.000Z',
      coverUrl: null,
    };
    replies.push({ status: 200, body: { data: [gone], next: null } });
    await userEvent.click(screen.getByRole('radio', { name: 'Deleted' }));
    expect(await screen.findByText(/Removed for good on/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Old shoot/ })).toBeNull();
    replies.push({ status: 200, body: { data: { id: 'd1' } } });
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(screen.queryByText('Old shoot')).toBeNull());
    const restoreCall = fetchMock.mock.calls.find((c) => String(c[0]) === '/api/admin/galleries/d1/restore');
    expect((restoreCall![1] as RequestInit).method).toBe('POST');
  });
});
