import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SplitSuggestion } from './SplitSuggestion';

const at = (hhmm: string) => `2026-09-14T${hhmm}:00`;
/** `n` capture times from `start`, two minutes apart. */
const burst = (start: string, n: number) => {
  const [h, m] = start.split(':').map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => {
    const t = h * 60 + m + 2 * i;
    return at(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
  });
};

let fetchMock: ReturnType<typeof vi.fn>;
let keys: string[];
const calls = () => fetchMock.mock.calls.map((c) => [String(c[0]), (c[1] as RequestInit | undefined)?.method ?? 'GET'] as const);

beforeEach(() => {
  keys = [...burst('14:00', 6), ...burst('16:00', 5), '~'];
  fetchMock = vi.fn(async (url: string) =>
    url.endsWith('/capture-times')
      ? new Response(JSON.stringify({ data: { keys, count: keys.length, maxTakenKey: '~', tooMany: false } }), { status: 200 })
      : new Response(JSON.stringify({ data: { sets: [{ id: 's2', name: 'Party' }] } }), { status: 201 }),
  );
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const mount = (onDone = vi.fn(), onDismiss = vi.fn()) => render(<SplitSuggestion galleryId="g1" setId="s1" setName="Photos" onDone={onDone} onDismiss={onDismiss} />);

describe('the auto-split suggestion (T5.11)', () => {
  it('shows the parts: the first stays in the set (with the untimed photos), the later ones named by their time span', async () => {
    mount();
    expect(await screen.findByText('These photos were taken in parts. Split them into sets?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Split into 2 sets' })).toBeEnabled();
    expect(screen.getByText(/with the photos that have no capture time/)).toBeInTheDocument();
    expect(screen.getByText('Photos: 6 photos, 14:00–14:10')).toBeInTheDocument();
    expect(screen.getByLabelText('New set: 5 photos, 16:00–16:08')).toHaveValue('16:00–16:08');
  });

  it('confirming sends the later groups (edited names, first capture times) and the guard', async () => {
    const onDone = vi.fn();
    mount(onDone);
    const name = await screen.findByLabelText('New set: 5 photos, 16:00–16:08');
    await userEvent.clear(name);
    await userEvent.type(name, 'Party');
    await userEvent.click(screen.getByRole('button', { name: 'Split into 2 sets' }));
    expect(onDone).toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toBe('/api/admin/galleries/g1/sets/split');
    expect(JSON.parse(String(init.body))).toEqual({ sourceSetId: 's1', expect: { count: 12, maxTakenKey: '~' }, groups: [{ name: 'Party', from: at('16:00') }] });
  });

  it('a gap that joins the parts keeps the card (to change it back) and disables Split', async () => {
    mount();
    await screen.findByText(/taken in parts/);
    await userEvent.selectOptions(screen.getByLabelText('Gap between parts'), '120');
    expect(screen.getByRole('status')).toHaveTextContent('At this gap the photos make one part.');
    expect(screen.getByRole('button', { name: 'Split' })).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText('Gap between parts'), '60');
    expect(screen.getByRole('button', { name: 'Split into 2 sets' })).toBeEnabled();
  });

  it('nothing to suggest (one part, or a part under 5 photos): nothing is shown, no split is sent', async () => {
    keys = [...burst('14:00', 6), ...burst('16:00', 4)];
    mount();
    await vi.waitFor(() => expect(calls()).toEqual([['/api/admin/galleries/g1/sets/s1/capture-times', 'GET']]));
    expect(screen.queryByText(/taken in/)).toBeNull();
  });

  it('Keep as one set dismisses it', async () => {
    const onDismiss = vi.fn();
    mount(vi.fn(), onDismiss);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep as one set' }));
    expect(onDismiss).toHaveBeenCalled();
  });
});
