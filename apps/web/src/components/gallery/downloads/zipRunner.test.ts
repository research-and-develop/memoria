import { describe, expect, it, vi } from 'vitest';

import { DownloadError, type DownloadFile, type QueueDeps } from '@/lib/downloads/urlQueue';
import type { ZipDevice } from '@/lib/downloads/parts';

import type { ZipBase } from './store';
import { createZipRunner, failureMessage, readResume, type SavePicker, type ZipRunnerEnv } from './zipRunner';

/** The ZIP panel's runner (plan p09 T9.4): where a ZIP goes, its names, and Retry from the failed photo. */
const DESKTOP: ZipDevice = { savePicker: false, maxTouchPoints: 0, shortSide: 1080 };
const CHROME: ZipDevice = { savePicker: true, maxTouchPoints: 0, shortSide: 1080 };
const SETS = [
  { id: 's1', name: 'Ceremony' },
  { id: 's2', name: 'Party' },
];
const base = (over: Partial<ZipBase> = {}): ZipBase => ({ action: 'a1', slug: 'anna-tom', size: 'full', scope: { kind: 'set', setId: 's1' }, galleryTitle: 'Anna & Tom', sets: SETS, ...over });
const file = (n: number, setId = 's1'): DownloadFile => ({ photoId: `p${n}`, setId, name: `IMG_${n}.jpg`, bytes: 10, url: `https://r2.example/p${n}` });

/** Pages answer the POSTs in turn; storage answers `bytes of pN`, or a network error for `fails`. */
function env(device: ZipDevice, pages: { files: DownloadFile[]; next: string | null }[], fails = new Set<string>(), picker: SavePicker | null = null) {
  const saved: { name: string; blob: Blob }[] = [];
  const deps: QueueDeps = {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') return new Response(JSON.stringify({ data: pages.shift() }), { status: 200 });
      const id = String(input).split('/').pop()!;
      if (fails.has(id)) throw new TypeError('reset');
      return new Response(`bytes of ${id}`);
    }) as typeof fetch,
    sleep: async () => {},
  };
  const e: ZipRunnerEnv = { deps, device: () => device, picker, save: (blob, name) => void saved.push({ blob, name }) };
  return { env: e, saved };
}

/** The entry names of a STORE archive, from its central directory. */
async function names(blob: Blob): Promise<string[]> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(buf.buffer);
  let eocd = buf.length - 22;
  while (view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  let at = view.getUint32(eocd + 16, true);
  const out: string[] = [];
  for (let i = 0; i < view.getUint16(eocd + 10, true); i++) {
    const len = view.getUint16(at + 28, true);
    out.push(new TextDecoder().decode(buf.subarray(at + 46, at + 46 + len)));
    at += 46 + len + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return out;
}

const run = (runner: ReturnType<typeof createZipRunner>, job: ZipBase, prepared: unknown, resume: unknown = null) =>
  runner.run({ ...job, prepared, resume, signal: new AbortController().signal, onProgress: () => {} });

describe('prepare', () => {
  it('parts: resolves null without a picker', async () => {
    const picker = vi.fn<SavePicker>();
    const { env: e } = env(DESKTOP, [], new Set(), picker);
    await expect(createZipRunner(e).prepare({ ...base(), resume: null })).resolves.toBeNull();
    expect(picker).not.toHaveBeenCalled();
  });

  it('stream: opens the picker at once (in the click), named for the set, Part N for a Retry', async () => {
    const writable = new WritableStream<Uint8Array>();
    const picker = vi.fn<SavePicker>(async () => ({ createWritable: async () => writable }));
    const { env: e } = env(CHROME, [], new Set(), picker);
    const runner = createZipRunner(e);
    const pending = runner.prepare({ ...base(), resume: null });
    expect(picker).toHaveBeenCalledTimes(1); // synchronously, before any await
    expect(await pending).toBe(writable);
    void runner.prepare({ ...base({ scope: { kind: 'all' } }), resume: { from: { cursor: 'c', chunk: 0, skip: 3 }, nextPart: 2 } });
    expect(picker.mock.calls.map(([o]) => o.suggestedName)).toEqual(['Anna & Tom - Ceremony.zip', 'Anna & Tom - Part 2.zip']);
    expect(picker.mock.calls[0]![0].types).toEqual([{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }]);
  });

  it('a closed picker rejects (the store says cancelled)', async () => {
    const picker = vi.fn<SavePicker>(async () => {
      throw new DOMException('The user aborted a request.', 'AbortError');
    });
    const { env: e } = env(CHROME, [], new Set(), picker);
    await expect(createZipRunner(e).prepare({ ...base(), resume: null })).rejects.toThrow();
  });
});

describe('run', () => {
  it('Download set: one part named for the set, the photographer’s filenames', async () => {
    const { env: e, saved } = env(DESKTOP, [{ files: [file(1), file(2)], next: null }]);
    expect(await run(createZipRunner(e), base(), null)).toEqual({ ok: true });
    expect(saved.map((s) => s.name)).toEqual(['Anna & Tom - Ceremony.zip']);
    expect(await names(saved[0]!.blob)).toEqual(['IMG_1.jpg', 'IMG_2.jpg']);
  });

  it('Download all: a folder per set; with one set, no folder', async () => {
    const many = env(DESKTOP, [{ files: [file(1, 's1'), file(2, 's2')], next: null }]);
    await run(createZipRunner(many.env), base({ scope: { kind: 'all' } }), null);
    expect(many.saved.map((s) => s.name)).toEqual(['Anna & Tom.zip']);
    expect(await names(many.saved[0]!.blob)).toEqual(['Ceremony/IMG_1.jpg', 'Party/IMG_2.jpg']);

    const one = env(DESKTOP, [{ files: [file(1, 's1')], next: null }]);
    await run(createZipRunner(one.env), base({ scope: { kind: 'all' }, sets: [SETS[0]!] }), null);
    expect(await names(one.saved[0]!.blob)).toEqual(['IMG_1.jpg']);
  });

  it('Download my favourites (T9.6): "<Gallery> - Favourites.zip", flat (no set folders), names de-duplicated; the picker named the same', async () => {
    const { env: e, saved } = env(DESKTOP, [
      { files: [file(1, 's1')], next: 'c1' },
      { files: [{ ...file(2, 's2'), name: 'IMG_1.jpg' }], next: null },
    ]);
    expect(await run(createZipRunner(e), base({ scope: { kind: 'favourites' } }), null)).toEqual({ ok: true });
    expect(saved.map((s) => s.name)).toEqual(['Anna & Tom - Favourites.zip']);
    expect(await names(saved[0]!.blob)).toEqual(['IMG_1.jpg', 'IMG_1 (2).jpg']);

    const picker = vi.fn<SavePicker>(async () => ({ createWritable: async () => new WritableStream<Uint8Array>() }));
    void createZipRunner(env(CHROME, [], new Set(), picker).env).prepare({ ...base({ scope: { kind: 'favourites' } }), resume: null });
    expect(picker.mock.calls[0]![0].suggestedName).toBe('Anna & Tom - Favourites.zip');
  });

  it('a failed photo: the files before it saved as Part 1; Retry with the resume writes Part 2 from that photo', async () => {
    const first = env(DESKTOP, [{ files: [file(1), file(2), file(3)], next: null }], new Set(['p2']));
    const runner = createZipRunner(first.env);
    const result = await run(runner, base(), null);
    expect(result).toMatchObject({ ok: false, reason: 'file', message: 'A photo could not be downloaded. Retry continues from it.' });
    if (result.ok) throw new Error('expected a failure');
    expect(readResume(result.resume)).toEqual({ from: { cursor: null, chunk: 0, skip: 1 }, nextPart: 2 });
    expect(first.saved.map((s) => s.name)).toEqual(['Anna & Tom - Ceremony - Part 1.zip']);

    const retry = env(DESKTOP, [{ files: [file(1), file(2), file(3)], next: null }]);
    expect(await run(createZipRunner(retry.env), base(), null, result.resume)).toEqual({ ok: true });
    expect(retry.saved.map((s) => s.name)).toEqual(['Anna & Tom - Ceremony - Part 2.zip']);
    expect(await names(retry.saved[0]!.blob)).toEqual(['IMG_2.jpg', 'IMG_3.jpg']);
  });

  it('stream: writes into the picked file and saves nothing else', async () => {
    const chunks: Uint8Array[] = [];
    let closed = false;
    const writable = new WritableStream<Uint8Array>({ write: (c) => void chunks.push(new Uint8Array(c)), close: () => void (closed = true) });
    const { env: e, saved } = env(CHROME, [{ files: [file(1)], next: null }]);
    expect(await run(createZipRunner(e), base(), writable)).toEqual({ ok: true });
    expect(closed).toBe(true);
    expect(saved).toEqual([]);
    expect(await names(new Blob(chunks.map((c) => c.slice().buffer)))).toEqual(['IMG_1.jpg']);
  });
});

describe('readResume and failureMessage', () => {
  it.each([
    [null, null],
    ['x', null],
    [{ from: { cursor: null, chunk: 0, skip: 0 }, nextPart: 1 }, { from: { cursor: null, chunk: 0, skip: 0 }, nextPart: 1 }],
    [{ from: { cursor: 'c', chunk: 0, skip: 2 }, nextPart: 3 }, { from: { cursor: 'c', chunk: 0, skip: 2 }, nextPart: 3 }],
    [{ from: { cursor: 1, chunk: 0, skip: 0 }, nextPart: 1 }, null],
    [{ from: { cursor: null, chunk: 0, skip: 0 }, nextPart: 0 }, null],
    [{ from: null, nextPart: 2 }, null],
  ])('readResume(%j)', (value, expected) => expect(readResume(value)).toEqual(expected));

  it.each([
    [new DownloadError('network', 'x'), 'The connection dropped. Retry continues where it stopped.'],
    [new DownloadError('rate-limited', 'x', { retryAfterSeconds: 30 }), 'Too many downloads for now. Try again in a minute.'],
    [new DownloadError('rate-limited', 'x', { retryAfterSeconds: 600 }), 'Too many downloads for now. Try again in 10 minutes.'],
    [new DownloadError('not-allowed', 'x'), 'Downloads are closed for this gallery.'],
    [new DownloadError('failed', 'Start it again.'), 'Start it again.'],
  ])('failureMessage(%s)', (error, text) => expect(failureMessage(error)).toBe(text));
});
