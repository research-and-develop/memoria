import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProofingOverview, ProofingVisitor } from '@/lib/proofing/admin';
import { visitorLabel } from '@/lib/proofing/label';

import { DeleteGalleryCard, selectionsWarning } from './DeleteGalleryCard';
import { PhotoGrid } from './PhotoGrid';
import { ProofingCard, selectedText } from './ProofingCard';
import { ProofingSettingsCard } from './ProofingSettingsCard';
import { proofingBody, proofingValue } from './proofingValue';

/** The studio side of proofing (plan p07 T7.8): the settings card, the Proofing card, the badges, the delete warning. */
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

type Reply = { status: number; body: unknown };
let replies: Record<string, Reply[]>;
let fetchMock: ReturnType<typeof vi.fn>;
const bodyOf = (method: string) => {
  const call = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === method);
  return JSON.parse(String((call![1] as RequestInit).body)) as Record<string, unknown>;
};

beforeEach(() => {
  replies = {};
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url.split('?')[0]}`;
    const r = replies[key]?.shift() ?? { status: 200, body: { data: {} } };
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const G = 'g1';
const SAVED = { enabled: null, mode: 'favourites' as const, included: '', filenames: false, notes: true, retouch: true };

describe('the proofing values', () => {
  it('stored settings → the form, and the form → the API body (blank = no number)', () => {
    expect(proofingValue({ enabled: null, mode: 'favourites' as const, included: null, filenames: false, notes: true, retouch: true })).toEqual(SAVED);
    expect(proofingValue({ enabled: true, mode: 'favourites' as const, included: 50, filenames: true, notes: false, retouch: false })).toEqual({ enabled: true, mode: 'favourites' as const, included: '50', filenames: true, notes: false, retouch: false });
    expect(proofingBody({ enabled: false, mode: 'favourites' as const, included: '', filenames: true, notes: false, retouch: true })).toEqual({ proofing: { enabled: false, mode: 'favourites' as const, included: null, filenames: true, notes: false, retouch: true } });
    expect(proofingBody({ enabled: null, mode: 'favourites' as const, included: '012', filenames: false, notes: true, retouch: true }).proofing.included).toBe(12);
    // How they choose (D7.18) goes both ways.
    expect(proofingValue({ enabled: true, mode: 'approval', included: null, filenames: true, notes: true, retouch: true }).mode).toBe('approval');
    expect(proofingBody({ enabled: true, mode: 'approval', included: '', filenames: true, notes: true, retouch: true }).proofing.mode).toBe('approval');
  });

  it.each([
    [{ name: 'Maria', email: 'maria@example.com', guestNo: null }, 'Maria'],
    [{ name: null, email: 'maria@example.com', guestNo: null }, 'maria@example.com'],
    [{ name: null, email: null, guestNo: 3 }, 'Guest 3'],
  ])('visitorLabel(%j) = %s (D7.23)', (visitor, label) => expect(visitorLabel(visitor)).toBe(label));

  it.each([
    [12, 50, '12 of 50'],
    [1, null, '1 photo'],
    [7, null, '7 photos'],
  ])('selectedText(%d, %s) = %s', (photos, included, text) => expect(selectedText(photos, included)).toBe(text));

  it.each([
    [1, 'Its submitted selection is deleted with it.'],
    [2, '2 submitted selections are deleted with it.'],
    [1000, 'More than 999 submitted selections are deleted with it.'],
  ])('selectionsWarning(%d)', (n, text) => expect(selectionsWarning(n)).toBe(text));
});

describe('ProofingSettingsCard', () => {
  it('Save is off until something changes; it PATCHes proofing, then reloads', async () => {
    const onChanged = vi.fn();
    render(<ProofingSettingsCard galleryId={G} purpose="selection" saved={SAVED} onChanged={onChanged} />);
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Photos included'), '50');
    expect(screen.queryByRole('radio', { name: /Their email/ })).toBeNull(); // the Visitors card asks it (D7.23, p09 D9.4)
    await userEvent.click(screen.getByRole('switch', { name: 'Notes on photos' }));
    await userEvent.click(screen.getByRole('switch', { name: 'Retouch requests' }));
    await userEvent.click(save);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(bodyOf('PATCH')).toEqual({ proofing: { enabled: null, mode: 'favourites' as const, included: 50, filenames: false, notes: false, retouch: false } });
  });

  it('How they choose (D7.18): Approve or reject turns Show filenames on (D7.2), and both are saved', async () => {
    const onChanged = vi.fn();
    render(<ProofingSettingsCard galleryId={G} purpose="selection" saved={SAVED} onChanged={onChanged} />);
    const choose = screen.getByRole('radiogroup', { name: 'How they choose' });
    expect(within(choose).getByRole('radio', { name: 'Hearts' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Show filenames' })).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(within(choose).getByRole('radio', { name: 'Approve or reject' }));
    expect(screen.getByRole('switch', { name: 'Show filenames' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/approves or rejects each photo/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(bodyOf('PATCH')).toMatchObject({ proofing: { mode: 'approval', filenames: true } });
  });

  it('switching it off on a selection gallery sends false and hides the other fields; Undo changes brings them back', async () => {
    render(<ProofingSettingsCard galleryId={G} purpose="selection" saved={SAVED} onChanged={vi.fn()} />);
    await userEvent.click(screen.getByRole('switch', { name: 'Let your client choose favourites' }));
    expect(screen.queryByLabelText('Photos included')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo changes' }));
    expect(screen.getByLabelText('Photos included')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Let your client choose favourites' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bodyOf('PATCH')).toMatchObject({ proofing: { enabled: false } }));
  });

  it('shows the server’s field error next to the number', async () => {
    replies[`PATCH /api/admin/galleries/${G}`] = [
      { status: 400, body: { error: 'x', errorCode: 'INVALID_PARAMS', details: { field: 'proofing.included', message: 'Enter a number of photos from 1 to 5000, or leave it blank.' } } },
    ];
    render(<ProofingSettingsCard galleryId={G} purpose="selection" saved={SAVED} onChanged={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('Photos included'), '9999');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter a number of photos from 1 to 5000, or leave it blank.')).toBeInTheDocument();
  });
});

const visitor = (over: Partial<ProofingVisitor>): ProofingVisitor => ({
  id: crypto.randomUUID(),
  label: 'Maria',
  email: null,
  photos: 0,
  status: 'choosing',
  submittedAt: null,
  note: null,
  createdAt: '2026-11-27T10:00:00.000Z',
  ...over,
});
const withOverview = (data: ProofingOverview) => {
  replies[`GET /api/admin/galleries/${G}/proofing`] = [{ status: 200, body: { data } }];
};

describe('ProofingCard', () => {
  it('a row per visitor: the label, the email under a name, the count against the number included (over in the alert tone), the status and the note', async () => {
    withOverview({
      on: true,
      included: 50,
      more: false,
      visitors: [
        visitor({ label: 'Maria', email: 'maria@example.com', photos: 52, status: 'submitted', submittedAt: '2026-11-07T21:14:00.000Z', note: 'The first two for the album' }),
        visitor({ label: 'Guest 1', photos: 12, status: 'reopened' }),
        visitor({ label: 'jonas@example.com', photos: 0 }),
      ],
    });
    render(<ProofingCard galleryId={G} version={0} />);
    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText('Maria')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('maria@example.com')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('52 of 50 · 2 over')).toHaveClass('text-alert');
    // "Submitted 7 Nov 2026, 21:14" (the browser look caught "Submitted7 Nov": a flex pill drops the space between children).
    expect(within(rows[0]!).getByText(/^Submitted/).textContent).toMatch(/^Submitted \d/);
    expect(within(rows[0]!).getByText('“The first two for the album”')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Reopened')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('12 of 50')).not.toHaveClass('text-alert');
    expect(within(rows[2]!).getByText('Choosing')).toBeInTheDocument();
  });

  it('on with no visitors: says so; off with no visitors: no card at all', async () => {
    withOverview({ on: true, included: null, more: false, visitors: [] });
    const { unmount } = render(<ProofingCard galleryId={G} version={0} />);
    expect(await screen.findByText(/No one has opened the gallery to choose yet/)).toBeInTheDocument();
    unmount();
    withOverview({ on: false, included: null, more: false, visitors: [] });
    const { container } = render(<ProofingCard galleryId={G} version={0} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(container).toBeEmptyDOMElement();
  });

  it('more than 200 visitors: says only the most recent are shown', async () => {
    withOverview({ on: true, included: null, more: true, visitors: [visitor({ photos: 3 })] });
    render(<ProofingCard galleryId={G} version={0} />);
    expect(await screen.findByText('The 200 most recent visitors are shown.')).toBeInTheDocument();
    expect(screen.getByText('3 photos')).toBeInTheDocument();
  });
});

describe('the heart badge and the delete warning', () => {
  it('a photo with hearts shows ♥ and the count, read as visitors’ favourites; none without', async () => {
    replies[`GET /api/admin/galleries/${G}/photos`] = [
      {
        status: 200,
        body: {
          data: [
            { id: 'p1', filename: 'IMG_1.jpg', width: 3, height: 2, color: '#777777', hidden: false, status: 'ready', thumbUrl: '/t/1', hearts: 2 },
            { id: 'p2', filename: 'IMG_2.jpg', width: 3, height: 2, color: '#777777', hidden: false, status: 'ready', thumbUrl: '/t/2', hearts: 0 },
          ],
          next: null,
        },
      },
    ];
    render(<PhotoGrid galleryId={G} setId="s1" coverId={null} version={0} selected={new Set()} onSelectedChange={vi.fn()} />);
    const tiles = await screen.findAllByRole('listitem');
    const badge = within(tiles[0]!).getByText('2 visitors’ favourite').closest('span.rounded-full');
    expect(badge).toHaveTextContent('♥ 2');
    expect(within(badge as HTMLElement).getByText('♥ 2')).toHaveAttribute('aria-hidden', 'true');
    expect(within(tiles[1]!).queryByText('♥', { exact: false })).toBeNull();
  });

  it('the delete card and its dialog say the submitted selections go with the gallery', async () => {
    render(<DeleteGalleryCard galleryId={G} title="Maria & Jonas" submittedSelections={2} />);
    // The card (the dialog is in the DOM, closed, too).
    expect(screen.getAllByText('2 submitted selections are deleted with it.')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Delete gallery' }));
    expect(within(screen.getByRole('dialog')).getByText('2 submitted selections are deleted with it.')).toBeInTheDocument();
  });

  it('without submitted selections there is no warning', () => {
    render(<DeleteGalleryCard galleryId={G} title="Maria & Jonas" />);
    expect(screen.queryByText(/submitted selection/)).toBeNull();
  });
});
