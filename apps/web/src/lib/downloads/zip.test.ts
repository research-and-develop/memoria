import { describe, expect, it } from 'vitest';
import { runZip, type ZipJob, type ZipProgress, type ZipTarget } from './zip';
import { DownloadError, type DownloadFile, type QueueDeps, type QueueInput } from './urlQueue';

/** The entries of a STORE archive: name → text, read from its central directory. */
async function unzip(blob: Blob): Promise<Map<string, string>> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(buf.buffer);
  let eocd = buf.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('no end of central directory');
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const out = new Map<string, string>();
  const text = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('bad central directory');
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const skip = nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = text.decode(buf.subarray(at + 46, at + 46 + nameLen));
    const data = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    out.set(name, text.decode(buf.subarray(data, data + size)));
    at += 46 + skip;
  }
  return out;
}

const ACTION = '7d1e9f0c-2b6a-4c1e-9a43-0f5c2d7e8b19';
const f = (n: number, opts: Partial<DownloadFile> = {}): DownloadFile => ({
  photoId: `p${n}`,
  setId: 's1',
  name: `IMG_${n}.jpg`,
  bytes: 100,
  url: `https://r2.example/p${n}`,
  ...opts,
});

type Page = { files: DownloadFile[]; next: string | null } | { status: number; errorCode: string };

/** Pages answer the POSTs in turn; a storage GET answers `bytes of <photoId>` unless `fails` names it. */
function net(pages: Page[], fails: Set<string> = new Set(), onGet?: (url: string) => void): QueueDeps {
  return {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      const url = String(input);
      if (init?.method === 'POST') {
        const page = pages.shift();
        if (!page) throw new Error('unexpected page request');
        if ('status' in page) return new Response(JSON.stringify({ error: 'x', errorCode: page.errorCode }), { status: page.status });
        return new Response(JSON.stringify({ data: page }), { status: 200 });
      }
      onGet?.(url);
      const id = url.split('/').pop() ?? '';
      if (fails.has(id)) throw new TypeError('reset');
      return new Response(`bytes of ${id}`, { headers: { 'Last-Modified': 'Tue, 01 Dec 2026 10:00:00 GMT' } });
    }) as typeof fetch,
    sleep: async () => {},
  };
}

function partsTarget(limit = 1e9) {
  const saved: Array<{ name: string; blob: Blob }> = [];
  const target: ZipTarget = { mode: 'parts', limit, save: async (blob, name) => void saved.push({ name, blob }) };
  return { target, saved };
}

function streamTarget() {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const state = { closed: false, aborted: false };
  const writable = new WritableStream<Uint8Array>({
    write: (c) => void chunks.push(new Uint8Array(c)),
    close: () => void (state.closed = true),
    abort: () => void (state.aborted = true),
  });
  return { target: { mode: 'stream', writable } as ZipTarget, state, blob: () => new Blob(chunks) };
}

const input = (scope: QueueInput['scope'], signal?: AbortSignal): QueueInput => ({ slug: 'anna-tom', action: ACTION, size: 'full', scope, signal });
const job = (deps: QueueDeps, target: ZipTarget, over: Partial<ZipJob> = {}): ZipJob => ({
  deps,
  input: input({ kind: 'set', setId: 's1' }),
  galleryTitle: 'Anna & Tom',
  setTitle: 'Ceremony',
  folders: null,
  target,
  ...over,
});

describe('runZip, parts', () => {
  it('one part: named without a part number, the files as they came', async () => {
    const { target, saved } = partsTarget();
    const progress: ZipProgress[] = [];
    const out = await runZip(job(net([{ files: [f(1), f(2)], next: 'c' }, { files: [f(3)], next: null }]), target, { onProgress: (p) => progress.push(p) }));
    expect(out).toEqual({ ok: true, files: 3, partsSaved: 1 });
    expect(saved.map((s) => s.name)).toEqual(['Anna & Tom - Ceremony.zip']);
    expect([...(await unzip(saved[0]!.blob))]).toEqual([
      ['IMG_1.jpg', 'bytes of p1'],
      ['IMG_2.jpg', 'bytes of p2'],
      ['IMG_3.jpg', 'bytes of p3'],
    ]);
    expect(progress.at(-1)).toEqual({ files: 3, bytes: 33, part: 1, partsSaved: 1 });
  });

  it('cuts parts by the planned sizes and entry headers, all numbered', async () => {
    // Each entry plans its bytes + 146 (headers for a 9-byte path): 346, 346 | 346 | 1046 | 156.
    const { target, saved } = partsTarget(800);
    const files = [f(1, { bytes: 200 }), f(2, { bytes: 200 }), f(3, { bytes: 200 }), f(4, { bytes: 900 }), f(5, { bytes: 10 })];
    const out = await runZip(job(net([{ files, next: null }]), target));
    expect(out).toMatchObject({ ok: true, files: 5, partsSaved: 4 });
    expect(saved.map((s) => s.name)).toEqual([
      'Anna & Tom - Ceremony - Part 1.zip',
      'Anna & Tom - Ceremony - Part 2.zip',
      'Anna & Tom - Ceremony - Part 3.zip',
      'Anna & Tom - Ceremony - Part 4.zip',
    ]);
    const contents = await Promise.all(saved.map(async (s) => [...(await unzip(s.blob)).keys()]));
    expect(contents).toEqual([['IMG_1.jpg', 'IMG_2.jpg'], ['IMG_3.jpg'], ['IMG_4.jpg'], ['IMG_5.jpg']]);
  });

  it('Download all: one folder per set, repeats renamed within a folder', async () => {
    const { target, saved } = partsTarget();
    const pages: Page[] = [
      { files: [f(1, { setId: 's1', name: 'a.jpg' }), f(2, { setId: 's1', name: 'a.jpg' })], next: 'c' },
      { files: [f(3, { setId: 's2', name: 'a.jpg' })], next: null },
    ];
    const folders = new Map([
      ['s1', 'Ceremony'],
      ['s2', 'Party/Night'],
    ]);
    await runZip(job(net(pages), target, { input: input({ kind: 'all' }), setTitle: null, folders }));
    expect(saved.map((s) => s.name)).toEqual(['Anna & Tom.zip']);
    expect([...(await unzip(saved[0]!.blob)).keys()]).toEqual(['Ceremony/a.jpg', 'Ceremony/a (2).jpg', 'Party_Night/a.jpg']);
  });

  it('a photo that fails ends the part with what it has; Retry continues from that photo in the next part', async () => {
    const { target, saved } = partsTarget();
    const first = await runZip(job(net([{ files: [f(1), f(2), f(3), f(4)], next: null }], new Set(['p3'])), target));
    expect(first).toMatchObject({ ok: false, files: 2, partsSaved: 1, nextPart: 2, resume: { cursor: null, chunk: 0, skip: 2 } });
    expect(first.ok === false && first.error.reason).toBe('file');
    expect(saved.map((s) => s.name)).toEqual(['Anna & Tom - Ceremony - Part 1.zip']);
    expect([...(await unzip(saved[0]!.blob)).keys()]).toEqual(['IMG_1.jpg', 'IMG_2.jpg']);

    if (first.ok) throw new Error('expected a failure');
    const retry = await runZip(job(net([{ files: [f(1), f(2), f(3), f(4)], next: null }]), target, { from: first.resume, firstPart: first.nextPart }));
    expect(retry).toEqual({ ok: true, files: 2, partsSaved: 1 });
    expect(saved.map((s) => s.name)).toEqual(['Anna & Tom - Ceremony - Part 1.zip', 'Anna & Tom - Ceremony - Part 2.zip']);
    expect([...(await unzip(saved[1]!.blob)).keys()]).toEqual(['IMG_3.jpg', 'IMG_4.jpg']);
  });

  it('a failure before any file saves nothing and keeps the part number', async () => {
    const { target, saved } = partsTarget();
    const out = await runZip(job(net([{ files: [f(1), f(2)], next: null }], new Set(['p1'])), target));
    expect(out).toMatchObject({ ok: false, files: 0, partsSaved: 0, nextPart: 1, resume: { skip: 0 } });
    expect(saved).toEqual([]);
  });

  it('a refused page (the PIN) keeps the files before it and resumes at that page', async () => {
    const { target, saved } = partsTarget();
    const out = await runZip(job(net([{ files: [f(1), f(2)], next: 'c2' }, { status: 403, errorCode: 'PIN_REQUIRED' }]), target));
    expect(out).toMatchObject({ ok: false, files: 2, partsSaved: 1, nextPart: 2, resume: { cursor: 'c2', chunk: 0, skip: 0 } });
    expect(out.ok === false && out.error).toBeInstanceOf(DownloadError);
    expect(out.ok === false && out.error.reason).toBe('pin');
    expect(saved.map((s) => s.name)).toEqual(['Anna & Tom - Ceremony - Part 1.zip']);
  });

  it('nothing to download saves nothing', async () => {
    const { target, saved } = partsTarget();
    expect(await runZip(job(net([{ files: [], next: null }]), target))).toEqual({ ok: true, files: 0, partsSaved: 0 });
    expect(saved).toEqual([]);
  });

  it('Cancel stops with an AbortError; parts already saved stay', async () => {
    const ctrl = new AbortController();
    const saved: string[] = [];
    const target: ZipTarget = {
      mode: 'parts',
      limit: 250,
      save: async (_blob, name) => {
        saved.push(name);
        ctrl.abort(); // Cancel pressed while part 2 is being built
      },
    };
    const files = [f(1, { bytes: 200 }), f(2, { bytes: 200 }), f(3, { bytes: 200 })];
    const error = await runZip(job(net([{ files, next: null }]), target, { input: input({ kind: 'set', setId: 's1' }, ctrl.signal) })).catch((e: unknown) => e);
    expect((error as DOMException).name).toBe('AbortError');
    expect(saved).toEqual(['Anna & Tom - Ceremony - Part 1.zip']);
  });
});

describe('runZip, stream', () => {
  it('writes one archive and closes the file', async () => {
    const { target, state, blob } = streamTarget();
    const out = await runZip(job(net([{ files: [f(1), f(2)], next: 'c' }, { files: [f(3)], next: null }]), target));
    expect(out).toEqual({ ok: true, files: 3, partsSaved: 1 });
    expect(state).toEqual({ closed: true, aborted: false });
    expect([...(await unzip(blob())).keys()]).toEqual(['IMG_1.jpg', 'IMG_2.jpg', 'IMG_3.jpg']);
  });

  it('never cuts parts, whatever the sizes', async () => {
    const { target, blob } = streamTarget();
    await runZip(job(net([{ files: [f(1, { bytes: 9e11 }), f(2, { bytes: 9e11 })], next: null }]), target));
    expect((await unzip(blob())).size).toBe(2);
  });

  it('a failure closes a valid archive with the files so far', async () => {
    const { target, state, blob } = streamTarget();
    const out = await runZip(job(net([{ files: [f(1), f(2)], next: null }], new Set(['p2'])), target));
    expect(out).toMatchObject({ ok: false, files: 1, partsSaved: 1, nextPart: 2, resume: { skip: 1 } });
    expect(state.closed).toBe(true);
    expect([...(await unzip(blob())).keys()]).toEqual(['IMG_1.jpg']);
  });

  it('a failure before any file aborts the file instead of leaving an empty ZIP', async () => {
    const { target, state } = streamTarget();
    const out = await runZip(job(net([{ status: 401, errorCode: 'NOT_IDENTIFIED' }]), target));
    expect(out).toMatchObject({ ok: false, files: 0, partsSaved: 0, nextPart: 1 });
    expect(out.ok === false && out.error.reason).toBe('identify');
    expect(state).toEqual({ closed: false, aborted: true });
  });

  it('Cancel aborts the file', async () => {
    const ctrl = new AbortController();
    const { target, state } = streamTarget();
    const deps = net([{ files: [f(1), f(2), f(3)], next: null }], new Set(), (url) => {
      if (url.endsWith('p2')) ctrl.abort();
    });
    const error = await runZip(job(deps, target, { input: input({ kind: 'set', setId: 's1' }, ctrl.signal) })).catch((e: unknown) => e);
    expect((error as DOMException).name).toBe('AbortError');
    expect(state.closed).toBe(false);
    expect(state.aborted).toBe(true);
  });
});
