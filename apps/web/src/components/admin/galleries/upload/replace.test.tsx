import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProcessOptions } from '@/lib/images/process';
import type { UploadSnapshot } from '@/lib/images/uploader';

import { chosenReplacements, ReplaceEditsButton, ReplacePhotoButton, type MatchPhoto } from './ReplaceEdits';
import { uploadSummary } from './UploadPanel';

/** Replace with edited versions (plan p05 M5, T5.12): the dialog, the one-photo button, the panel's words. */
const store = vi.hoisted(() => ({ add: vi.fn(), postJson: vi.fn() }));
vi.mock('@/lib/images/uploaderStore', () => ({
  postJson: (...args: unknown[]) => store.postJson(...args),
  uploaderFor: () => ({ add: store.add }),
}));

afterEach(() => {
  store.add.mockReset();
  store.postJson.mockReset();
});

const OPTIONS: ProcessOptions = { display: { longEdge: 1600, quality: 75 }, thumb: { longEdge: 800, quality: 70 }, watermark: null, watermarkUrl: null };
const SETS = [
  { id: 's1', name: 'Ceremony' },
  { id: 's2', name: 'Party' },
];
const photo = (id: string, filename: string, setId = 's1'): MatchPhoto => ({ photoId: id, filename, setId, rev: `rev${id}aaaa`.slice(0, 8), thumb: null });

/** Picks files through the drop zone's hidden input. */
function pick(files: File[]) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  fireEvent.change(input);
}

describe('ReplaceEditsButton', () => {
  it('matches the dropped files, lets one be picked among candidates, and queues each with its photo’s set and rev', async () => {
    const a = photo('p1', 'IMG_1.jpg');
    const b = photo('p2', 'IMG_2.jpg', 's2');
    const c = photo('p3', 'IMG_2.png', 's1');
    store.postJson.mockResolvedValue([{ name: 'IMG_1-edit.jpg', photo: a }, { name: 'IMG_2-edit.jpg', candidates: [b, c] }, { name: 'other.jpg' }]);
    render(<ReplaceEditsButton galleryId="g1" options={OPTIONS} sets={SETS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Replace with edited…' }));
    pick([new File(['1'], 'IMG_1-edit.jpg'), new File(['2'], 'IMG_2-edit.jpg'), new File(['3'], 'other.jpg')]);

    expect(await screen.findByText('Replaces IMG_1.jpg · Ceremony')).toBeTruthy();
    expect(store.postJson).toHaveBeenCalledWith('/api/admin/galleries/g1/revisions/match', { names: ['IMG_1-edit.jpg', 'IMG_2-edit.jpg', 'other.jpg'] }, expect.anything());
    expect(screen.getByText('No photo with this name: left out.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/2 files are left out/);
    expect(screen.getByRole('button', { name: 'Replace 1 photo' })).toBeTruthy();

    fireEvent.change(screen.getByRole('combobox', { name: 'Photo that IMG_2-edit.jpg replaces' }), { target: { value: 'p2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Replace 2 photos' }));
    expect(store.add).toHaveBeenCalledTimes(2);
    expect(store.add.mock.calls[0]![1]).toMatchObject({ galleryId: 'g1', setId: 's1', revision: { kind: 'replace', photoId: 'p1', baseRev: a.rev } });
    expect(store.add.mock.calls[1]![1]).toMatchObject({ setId: 's2', revision: { photoId: 'p2', baseRev: b.rev } });
    expect((store.add.mock.calls[0]![0] as { file: File }[])[0]!.file.name).toBe('IMG_1-edit.jpg');
    await waitFor(() => expect(screen.queryByText('Replaces IMG_1.jpg · Ceremony')).toBeNull());
  });

  it('a failed match says so and queues nothing', async () => {
    const { UploadApiError } = await import('@/lib/images/uploader');
    store.postJson.mockRejectedValue(new UploadApiError('Too many matches in an hour. Try again later.', 429, 'RATE_LIMITED'));
    render(<ReplaceEditsButton galleryId="g1" options={OPTIONS} sets={SETS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Replace with edited…' }));
    pick([new File(['1'], 'IMG_1-edit.jpg')]);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Too many matches/);
    expect((screen.getByRole('button', { name: 'Replace' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('chosenReplacements', () => {
  it('one file per photo: the first file that chose it wins; unpicked candidates are left out', () => {
    const a = photo('p1', 'IMG_1.jpg');
    const row = (key: number, answer: { name: string; photo?: MatchPhoto; candidates?: MatchPhoto[] }, pickId: string) => ({ key, file: new File([''], answer.name), answer, pick: pickId });
    const rows = [row(1, { name: 'a', photo: a }, 'p1'), row(2, { name: 'b', candidates: [a] }, 'p1'), row(3, { name: 'c', candidates: [a] }, '')];
    expect(chosenReplacements(rows).map((c) => c.row.key)).toEqual([1]);
  });
});

describe('ReplacePhotoButton', () => {
  it('a chosen file replaces that photo', () => {
    render(<ReplacePhotoButton galleryId="g1" options={OPTIONS} photo={{ id: 'p9', rev: 'abcd2345', setId: 's2', filename: 'IMG_9.jpg' }} />);
    const input = screen.getByLabelText('Edited version of IMG_9.jpg') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'IMG_9-edit.jpg')], configurable: true });
    fireEvent.change(input);
    expect(store.add).toHaveBeenCalledWith([{ file: expect.any(File), set: null }], expect.objectContaining({ setId: 's2', revision: { kind: 'replace', photoId: 'p9', baseRev: 'abcd2345' } }));
  });

  it('is disabled when the gallery’s watermark cannot be read', () => {
    render(<ReplacePhotoButton galleryId="g1" options={null} photo={{ id: 'p9', rev: 'abcd2345', setId: 's2', filename: 'IMG_9.jpg' }} />);
    expect((screen.getByRole('button', { name: 'Replace…' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('uploadSummary for replaces', () => {
  const COUNTS = { queued: 0, processing: 0, waiting: 0, uploading: 0, completing: 0, done: 0, duplicate: 0, refused: 0, failed: 0, cancelled: 0 };
  const file = (status: 'done' | 'uploading', replacing: boolean) => ({ key: 1, name: 'x.jpg', folder: null, status, sent: 0, total: 0, ...(replacing ? { revision: 'replace' as const } : {}) });
  it('says Replacing and replaced for a run of edits only', () => {
    const running: UploadSnapshot = { files: [file('uploading', true)], counts: { ...COUNTS, uploading: 1 }, running: true, bytes: { sent: 0, total: 0 }, startedAt: 0 };
    expect(uploadSummary(running, 0)).toMatch(/^Replacing 0 of 1 photo/);
    const done: UploadSnapshot = { ...running, files: [file('done', true)], counts: { ...COUNTS, done: 1 }, running: false };
    expect(uploadSummary(done, 0)).toBe('1 photo replaced');
    const mixed: UploadSnapshot = { ...done, files: [file('done', true), file('done', false)], counts: { ...COUNTS, done: 2 } };
    expect(uploadSummary(mixed, 0)).toBe('1 photo uploaded · 1 replaced');
  });
});
