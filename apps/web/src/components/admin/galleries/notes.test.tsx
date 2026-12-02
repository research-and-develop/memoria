import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DrawerVisitor } from '@/lib/proofing/admin';

import { PhotoGrid, proofingWords } from './PhotoGrid';
import { PhotoProofingDrawer } from './PhotoProofingDrawer';

/** The studio's side of notes (plan p07 T7.9): the grid's badge and the photo's drawer. */
type Reply = { status: number; body: unknown };
let replies: Record<string, Reply[]>;
let fetchMock: ReturnType<typeof vi.fn>;
const calls = (method: string, path: string) => fetchMock.mock.calls.filter((c) => ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method && String(c[0]).split('?')[0] === path);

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
const BASE = `/api/admin/galleries/${G}`;
const tile = (id: string, over: Record<string, unknown>) => ({ id, filename: `${id}.jpg`, width: 3, height: 2, color: '#777777', hidden: false, status: 'ready', thumbUrl: `/t/${id}`, ...over });

describe('proofingWords (the badge for a screen reader)', () => {
  it.each([
    [{ hearts: 1, retouch: 0, notes: 'none' }, '1 visitor’s favourite'],
    [{ hearts: 2, retouch: 1, notes: 'unread' }, '2 visitors’ favourite, 1 retouch asked for, unread notes'],
    [{ hearts: 0, retouch: 3, notes: 'read' }, '3 retouches asked for, notes, all read'],
    [{ hearts: 0, retouch: 0, notes: 'none' }, ''],
  ] as const)('%j → %s', (photo, words) => expect(proofingWords(photo)).toBe(words));
});

describe('the grid’s proofing badge', () => {
  beforeEach(() => {
    replies[`GET ${BASE}/photos`] = [
      {
        status: 200,
        body: {
          data: [
            tile('p1', { hearts: 2, notes: 'unread' }),
            tile('p2', { hearts: 0, notes: 'read' }),
            tile('p3', { hearts: 0, notes: 'none' }),
            tile('p4', { hearts: 0, notes: 'none', retouch: 2 }),
          ],
          next: null,
        },
      },
    ];
  });

  it('reads the hearts and whether a note is unread; a photo with neither has no badge', async () => {
    render(<PhotoGrid galleryId={G} setId="s1" coverId={null} version={0} selected={new Set()} onSelectedChange={vi.fn()} />);
    const tiles = await screen.findAllByRole('listitem');
    expect(tiles[0]).toHaveTextContent('2 visitors’ favourite, unread notes');
    expect(tiles[1]).toHaveTextContent('notes, all read');
    expect(tiles[2]).not.toHaveTextContent(/note|♥|retouch/);
    // A retouch alone still marks the photo (T7.10, D7.19).
    expect(tiles[3]).toHaveTextContent('2 retouches asked for');
  });

  it('with onOpenProofing the badge is a button (outside the checkbox’s label) that opens the photo', async () => {
    const onOpen = vi.fn();
    render(<PhotoGrid galleryId={G} setId="s1" coverId={null} version={0} selected={new Set()} onSelectedChange={vi.fn()} onOpenProofing={onOpen} />);
    // The whole name, exactly: one phrase, no gap before the comma (the Verification 3 look).
    const button = await screen.findByRole('button', { name: '2 visitors’ favourite, unread notes, open the client proofing of p1.jpg' });
    expect(button.closest('label')).toBeNull();
    await userEvent.click(button);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }));
    // p1 (hearts, notes), p2 (notes) and p4 (retouch only).
    expect(screen.getAllByRole('button', { name: /open the client proofing/ })).toHaveLength(3);
  });
});

describe('PhotoProofingDrawer', () => {
  const VISITORS: DrawerVisitor[] = [
    {
      id: 'v1',
      label: 'Maria',
      email: 'maria@example.com',
      hearted: true,
      retouch: [
        { kind: 'brighter', label: 'Brighter' },
        { kind: 'sepia', label: 'Other' },
      ],
      notes: [{ id: 'n1', author: 'visitor', body: 'Brighter?', createdAt: '2026-11-27T10:00:00.000Z', readAt: null }],
    },
    { id: 'v2', label: 'Guest 1', email: null, hearted: true, retouch: [], notes: [] },
  ];
  const open = (onChanged = vi.fn(), onClose = vi.fn()) => {
    render(<PhotoProofingDrawer galleryId={G} photo={{ id: 'p1', filename: 'IMG_1.jpg' }} onClose={onClose} onChanged={onChanged} />);
    return { onChanged, onClose };
  };

  beforeEach(() => {
    replies[`GET ${BASE}/photos/p1/proofing`] = [{ status: 200, body: { data: { visitors: VISITORS } } }];
    replies[`POST ${BASE}/photos/p1/proofing/read`] = [{ status: 200, body: { data: { marked: 1 } } }];
  });

  it('shows who chose the photo and each thread, and marks its notes read on open', async () => {
    const { onChanged } = open();
    const drawer = screen.getByRole('dialog', { name: 'Client proofing' });
    expect(drawer).toHaveTextContent('IMG_1.jpg');
    await within(drawer).findByText('Brighter?');
    const [maria, guest] = within(drawer).getAllByRole('listitem').filter((li) => li.parentElement?.parentElement === drawer.querySelector('.overflow-y-auto'));
    expect(maria).toHaveTextContent('Maria');
    expect(maria).toHaveTextContent('maria@example.com');
    expect(maria).toHaveTextContent('In their favourites');
    const asked = within(maria!).getByRole('list', { name: 'Retouches Maria asked for' });
    expect(within(asked).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Brighter', 'Other']);
    expect(guest).toHaveTextContent('Guest 1');
    expect(within(guest!).queryByRole('list', { name: /Retouches/ })).toBeNull();
    await waitFor(() => expect(calls('POST', `${BASE}/photos/p1/proofing/read`)).toHaveLength(1));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('answers in a visitor’s thread: the reply joins it and the grid is told', async () => {
    replies[`POST ${BASE}/notes`] = [{ status: 201, body: { data: { id: 'r1', author: 'studio', body: 'Sure', createdAt: '2026-11-27T11:00:00.000Z', readAt: null } } }];
    const { onChanged } = open();
    const box = await screen.findByRole('textbox', { name: 'Write to Maria' });
    await userEvent.type(box, 'Sure');
    await userEvent.click(screen.getAllByRole('button', { name: 'Answer' })[0]!);
    expect(await screen.findByText('Sure')).toBeInTheDocument();
    const [call] = calls('POST', `${BASE}/notes`);
    expect(JSON.parse(String((call![1] as RequestInit).body))).toEqual({ photoId: 'p1', visitorId: 'v1', body: 'Sure' });
    expect(onChanged).toHaveBeenCalled();
  });

  it('deletes a note after a confirmation; Keep leaves it', async () => {
    open();
    await screen.findByText('Brighter?');
    await userEvent.click(screen.getByRole('button', { name: 'Delete this note' }));
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(calls('DELETE', `${BASE}/notes/n1`)).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Delete this note' }));
    const confirm = screen.getByRole('group', { name: 'Delete this note?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Brighter?')).toBeNull());
    expect(calls('DELETE', `${BASE}/notes/n1`)).toHaveLength(1);
  });

  it('a photo nobody chose or wrote on says so', async () => {
    replies[`GET ${BASE}/photos/p1/proofing`] = [{ status: 200, body: { data: { visitors: [] } } }];
    replies[`POST ${BASE}/photos/p1/proofing/read`] = [{ status: 200, body: { data: { marked: 0 } } }];
    const { onChanged } = open();
    expect(await screen.findByText('No one has chosen this photo, asked for a retouch or written about it yet.')).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });
});
