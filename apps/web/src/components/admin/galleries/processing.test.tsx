import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProcessingCard, profileWords } from './ProcessingCard';
import type { UploadProfile } from './upload/GalleryUploader';

/** The Processing card (plan p05 M5, T5.13b, open question 19): stale photos, Reprocess, the profile change. */
const store = vi.hoisted(() => ({
  start: vi.fn(),
  cancel: vi.fn(),
  uploaderCancel: vi.fn(),
  feeder: { running: false, left: 0, skipped: 0, error: null as string | null },
}));
vi.mock('@/lib/images/uploaderStore', () => ({
  reprocessFeederFor: () => ({ start: store.start, cancel: store.cancel, subscribe: () => () => undefined, getSnapshot: () => store.feeder }),
  uploaderFor: () => ({ cancel: store.uploaderCancel, subscribe: () => () => undefined, getSnapshot: () => EMPTY }),
}));
const EMPTY = {
  files: [],
  counts: { queued: 0, processing: 0, waiting: 0, uploading: 0, completing: 0, done: 0, duplicate: 0, refused: 0, failed: 0, cancelled: 0 },
  running: false,
  bytes: { sent: 0, total: 0 },
  startedAt: null,
};

const PROFILE: UploadProfile = { processing: { display: { longEdge: 1600, quality: 75 }, thumb: { longEdge: 800, quality: 70 } }, watermark: null, imageUrl: null };
let fetchMock: ReturnType<typeof vi.fn>;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { data } : data), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  fetchMock = vi.fn(async (url: string) => (String(url).endsWith('/revisions/stale') ? json({ profileId: 'abcd2345', photoIds: ['p1', 'p2'] }) : json({ profileId: 'newid222' })));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  store.start.mockReset();
  store.feeder = { running: false, left: 0, skipped: 0, error: null };
});

describe('ProcessingCard', () => {
  it('says the profile, counts the photos made with an older one, and reprocesses them with the current options', async () => {
    render(<ProcessingCard galleryId="g1" profile={PROFILE} version={0} onChanged={vi.fn()} />);
    expect(screen.getByText(profileWords(PROFILE))).toBeTruthy();
    expect(await screen.findByText('2 photos were made with an older profile.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reprocess 2 photos' }));
    expect(store.start).toHaveBeenCalledWith(['p1', 'p2'], expect.objectContaining({ display: { longEdge: 1600, quality: 75 }, watermark: null }));
  });

  it('saves a changed profile, then the manager reloads', async () => {
    const onChanged = vi.fn();
    render(<ProcessingCard galleryId="g1" profile={PROFILE} version={0} onChanged={onChanged} />);
    fireEvent.change(screen.getAllByLabelText('Long edge (px, 400–4096)')[0]!, { target: { value: '2560' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const patch = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!;
    expect(String(patch[0])).toBe('/api/admin/galleries/g1/processing');
    expect(JSON.parse(String((patch[1] as RequestInit).body))).toEqual({ display: { longEdge: 2560, quality: 75 }, thumb: { longEdge: 800, quality: 70 }, watermark: 'none' });
  });

  it('while reprocessing: what is left, and Stop cancels the feeder and the uploader', async () => {
    store.feeder = { running: true, left: 12, skipped: 0, error: null };
    render(<ProcessingCard galleryId="g1" profile={PROFILE} version={0} onChanged={vi.fn()} />);
    expect(screen.getByRole('status').textContent).toMatch(/12 still to fetch/);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(store.cancel).toHaveBeenCalled();
    expect(store.uploaderCancel).toHaveBeenCalled();
  });

  it('nothing older: says so', async () => {
    fetchMock.mockImplementation(async () => json({ profileId: 'abcd2345', photoIds: [] }));
    render(<ProcessingCard galleryId="g1" profile={{ ...PROFILE, watermark: { kind: 'text' } }} version={0} onChanged={vi.fn()} />);
    expect(await screen.findByText('Every photo was made with this profile.')).toBeTruthy();
    expect(screen.getByText(/watermarked\.$/)).toBeTruthy();
  });
});
