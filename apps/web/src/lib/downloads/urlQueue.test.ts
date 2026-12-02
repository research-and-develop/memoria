import { describe, expect, it } from 'vitest';
import {
  DOWNLOAD_BATCH,
  DownloadError,
  failureOf,
  fetchFiles,
  listFiles,
  pageBody,
  parsePage,
  RETRY_DELAYS_MS,
  START,
  type DownloadFile,
  type QueueDeps,
  type QueueInput,
} from './urlQueue';

const ACTION = '7d1e9f0c-2b6a-4c1e-9a43-0f5c2d7e8b19';
const file = (n: number, setId = 's1'): DownloadFile => ({ photoId: `p${n}`, setId, name: `IMG_${n}.jpg`, bytes: n * 10, url: `https://r2.example/p${n}?sig=1` });
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

type Call = { url: string; body: Record<string, unknown> | null };

/** A fake network: `pages` answers the POSTs in turn; storage GETs answer by `storage` (default 200). */
function fakeNet(pages: Array<Response | Error>, storage: (url: string, attempt: number) => Response | Error = () => new Response('bytes')) {
  const calls: Call[] = [];
  const slept: number[] = [];
  const attempts = new Map<string, number>();
  let inFlight = 0;
  let maxInFlight = 0;
  const deps: QueueDeps = {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') {
        calls.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
        const next = pages.shift();
        if (!next) throw new Error(`unexpected page request ${url}`);
        if (next instanceof Error) throw next;
        return next;
      }
      calls.push({ url, body: null });
      const n = (attempts.get(url) ?? 0) + 1;
      attempts.set(url, n);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight--;
      const res = storage(url, n);
      if (res instanceof Error) throw res;
      return res;
    }) as typeof fetch,
    sleep: async (ms) => {
      slept.push(ms);
    },
  };
  return { deps, calls, slept, maxInFlight: () => maxInFlight };
}

const input = (scope: QueueInput['scope'], size: QueueInput['size'] = 'full'): QueueInput => ({ slug: 'anna-tom', action: ACTION, size, scope });

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

describe('pageBody', () => {
  it.each([
    ['all, first page', { kind: 'all' } as const, { cursor: null, chunk: 0 }, { action: ACTION, kind: 'all', size: 'full' }],
    ['all, with a cursor', { kind: 'all' } as const, { cursor: 'c2', chunk: 0 }, { action: ACTION, kind: 'all', size: 'full', cursor: 'c2' }],
    ['set', { kind: 'set', setId: 's1' } as const, { cursor: null, chunk: 0 }, { action: ACTION, kind: 'set', size: 'full', setId: 's1' }],
    ['set, with a cursor', { kind: 'set', setId: 's1' } as const, { cursor: 'c', chunk: 0 }, { action: ACTION, kind: 'set', size: 'full', setId: 's1', cursor: 'c' }],
    ['single', { kind: 'single', photoIds: ['p1'] } as const, { cursor: null, chunk: 0 }, { action: ACTION, kind: 'single', size: 'full', photoIds: ['p1'] }],
  ])('%s', (_name, scope, at, expected) => {
    expect(pageBody(input(scope), at)).toEqual(expected);
  });

  it('single sends ≤ 40 ids per chunk', () => {
    const ids = Array.from({ length: 95 }, (_, i) => `p${i}`);
    const chunks = [0, 1, 2].map((chunk) => pageBody(input({ kind: 'single', photoIds: ids }), { cursor: null, chunk }).photoIds as string[]);
    expect(chunks.map((c) => c.length)).toEqual([40, 40, 15]);
    expect(chunks.flat()).toEqual(ids);
    expect(DOWNLOAD_BATCH).toBe(40);
  });

  it('favourites (T9.6) page by the cursor, like all: no ids (the server reads the list)', () => {
    expect(pageBody(input({ kind: 'favourites' }), { cursor: null, chunk: 0 })).toEqual({ action: ACTION, kind: 'favourites', size: 'full' });
    expect(pageBody(input({ kind: 'favourites' }), { cursor: 'c2', chunk: 0 })).toEqual({ action: ACTION, kind: 'favourites', size: 'full', cursor: 'c2' });
  });
});

describe('parsePage', () => {
  it.each([
    ['a page', { files: [file(1)], next: 'c' }, true],
    ['the last page', { files: [file(1)], next: null }, true],
    ['an empty page at a set boundary', { files: [], next: 'c' }, true],
    ['unknown bytes', { files: [{ ...file(1), bytes: null }], next: null }, true],
    ['no files', { next: null }, false],
    ['no next', { files: [] }, false],
    ['an empty cursor', { files: [], next: '' }, false],
    ['a file without a url', { files: [{ ...file(1), url: '' }], next: null }, false],
    ['a file without a name', { files: [{ ...file(1), name: '' }], next: null }, false],
    ['negative bytes', { files: [{ ...file(1), bytes: -1 }], next: null }, false],
    ['not an object', 'nope', false],
  ])('%s', (_name, data, ok) => {
    expect(parsePage(data) !== null).toBe(ok);
  });
});

describe('failureOf', () => {
  it.each([
    [401, 'NOT_IDENTIFIED', 'identify'],
    [401, 'GALLERY_LOCKED', 'locked'],
    [401, 'SOMETHING', 'failed'],
    [403, 'IDENTITY_REQUIRED', 'identify-more'],
    [403, 'PIN_REQUIRED', 'pin'],
    [403, 'DOWNLOAD_NOT_ALLOWED', 'not-allowed'],
    [403, 'FORBIDDEN', 'failed'],
    [404, 'NOT_FOUND', 'gone'],
    [429, 'RATE_LIMITED', 'rate-limited'],
    [400, 'INVALID_PARAMS', 'failed'],
    [503, 'GALLERY_UNAVAILABLE', 'network'],
    [500, undefined, 'network'],
  ] as const)('%d %s → %s', (status, code, reason) => {
    expect(failureOf(status, code)).toBe(reason);
  });
});

describe('listFiles', () => {
  it('follows the cursor through empty pages until next is null', async () => {
    const net = fakeNet([
      json(200, { data: { files: [file(1), file(2)], next: 'c1' } }),
      json(200, { data: { files: [], next: 'c2' } }),
      json(200, { data: { files: [file(3, 's2')], next: null } }),
    ]);
    const listed = await collect(listFiles(net.deps, input({ kind: 'all' })));
    expect(listed.map((l) => l.file.photoId)).toEqual(['p1', 'p2', 'p3']);
    expect(listed.map((l) => l.at)).toEqual([
      { cursor: null, chunk: 0, skip: 0 },
      { cursor: null, chunk: 0, skip: 1 },
      { cursor: 'c2', chunk: 0, skip: 0 },
    ]);
    expect(net.calls.map((c) => [c.url, c.body?.cursor])).toEqual([
      ['/g/anna-tom/download', undefined],
      ['/g/anna-tom/download', 'c1'],
      ['/g/anna-tom/download', 'c2'],
    ]);
    expect(new Set(net.calls.map((c) => c.body?.action))).toEqual(new Set([ACTION]));
  });

  it('asks for the next page only when the consumer needs it', async () => {
    const net = fakeNet([json(200, { data: { files: [file(1)], next: 'c1' } }), json(200, { data: { files: [file(2)], next: null } })]);
    const it = listFiles(net.deps, input({ kind: 'set', setId: 's1' }));
    await it.next();
    expect(net.calls).toHaveLength(1);
    await it.return(undefined);
    expect(net.calls).toHaveLength(1);
  });

  it('resumes from a file: the page that held it, from that index', async () => {
    const net = fakeNet([json(200, { data: { files: [file(4), file(5), file(6)], next: null } })]);
    const listed = await collect(listFiles(net.deps, input({ kind: 'set', setId: 's1' }), { cursor: 'c3', chunk: 0, skip: 1 }));
    expect(listed.map((l) => l.file.photoId)).toEqual(['p5', 'p6']);
    expect(net.calls[0]?.body?.cursor).toBe('c3');
  });

  it('pages a single scope by id chunks, ignoring next', async () => {
    const ids = Array.from({ length: 41 }, (_, i) => `p${i}`);
    const net = fakeNet([json(200, { data: { files: [file(1)], next: null } }), json(200, { data: { files: [file(2)], next: null } })]);
    const listed = await collect(listFiles(net.deps, input({ kind: 'single', photoIds: ids })));
    expect(listed.map((l) => [l.file.photoId, l.at.chunk])).toEqual([
      ['p1', 0],
      ['p2', 1],
    ]);
    expect(net.calls.map((c) => (c.body?.photoIds as string[]).length)).toEqual([40, 1]);
  });

  it('pages favourites by the cursor until next is null, through an empty page at a set boundary', async () => {
    const net = fakeNet([
      json(200, { data: { files: [file(1)], next: 'c1' } }),
      json(200, { data: { files: [], next: 'c2' } }),
      json(200, { data: { files: [file(2)], next: null } }),
    ]);
    const listed = await collect(listFiles(net.deps, input({ kind: 'favourites' })));
    expect(listed.map((l) => l.file.photoId)).toEqual(['p1', 'p2']);
    expect(net.calls.map((c) => c.body?.cursor ?? null)).toEqual([null, 'c1', 'c2']);
    expect(net.calls.every((c) => c.body?.photoIds === undefined)).toBe(true);
  });

  it.each([
    [json(401, { error: 'x', errorCode: 'NOT_IDENTIFIED' }), 'identify', undefined],
    [json(403, { error: 'x', errorCode: 'PIN_REQUIRED', details: { message: 'Enter the PIN.' } }), 'pin', undefined],
    [json(429, { error: 'x', errorCode: 'RATE_LIMITED' }, { 'Retry-After': '120' }), 'rate-limited', 120],
    [json(429, { error: 'x', errorCode: 'RATE_LIMITED', details: { retryAfterSeconds: 30 } }), 'rate-limited', 30],
    [json(200, { data: { files: 'nope', next: null } }), 'failed', undefined],
    [new Response('<html>', { status: 400 }), 'failed', undefined],
  ])('a refused page throws its reason (%#)', async (res, reason, retryAfterSeconds) => {
    const net = fakeNet([res]);
    const error = await collect(listFiles(net.deps, input({ kind: 'all' }))).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DownloadError);
    expect((error as DownloadError).reason).toBe(reason);
    expect((error as DownloadError).extra.retryAfterSeconds).toBe(retryAfterSeconds);
    expect(net.slept).toEqual([]);
  });

  it('retries a page twice on a network failure or a 5xx, then gives up', async () => {
    const ok = fakeNet([new TypeError('offline'), json(503, { errorCode: 'GALLERY_UNAVAILABLE' }), json(200, { data: { files: [file(1)], next: null } })]);
    expect((await collect(listFiles(ok.deps, input({ kind: 'all' })))).map((l) => l.file.photoId)).toEqual(['p1']);
    expect(ok.slept).toEqual([...RETRY_DELAYS_MS]);

    const down = fakeNet([new TypeError('offline'), new TypeError('offline'), new TypeError('offline')]);
    const error = await collect(listFiles(down.deps, input({ kind: 'all' }))).catch((e: unknown) => e);
    expect((error as DownloadError).reason).toBe('network');
    expect(down.calls).toHaveLength(3);
  });

  it('an abort is not retried', async () => {
    const net = fakeNet([new DOMException('stop', 'AbortError')]);
    const error = await collect(listFiles(net.deps, input({ kind: 'all' }))).catch((e: unknown) => e);
    expect((error as DOMException).name).toBe('AbortError');
    expect(net.calls).toHaveLength(1);
  });
});

describe('fetchFiles', () => {
  const pageOf = (files: DownloadFile[], next: string | null = null) => json(200, { data: { files, next } });

  it('yields the files in order, at most 3 fetches in flight', async () => {
    const files = Array.from({ length: 7 }, (_, i) => file(i + 1));
    const net = fakeNet([pageOf(files)]);
    const q = input({ kind: 'set', setId: 's1' });
    const out = await collect(fetchFiles(net.deps, q, listFiles(net.deps, q)));
    expect(out.map((f) => f.file.photoId)).toEqual(files.map((f) => f.photoId));
    expect(await Promise.all(out.map((f) => f.blob.text()))).toEqual(Array(7).fill('bytes'));
    expect(net.maxInFlight()).toBeLessThanOrEqual(3);
    expect(net.calls.filter((c) => c.body === null).map((c) => c.url)).toEqual(files.map((f) => f.url));
  });

  it('fetches storage without cookies', async () => {
    const seen: RequestInit[] = [];
    const net = fakeNet([pageOf([file(1)])]);
    const base = net.deps.fetch;
    const deps: QueueDeps = { ...net.deps, fetch: ((u: RequestInfo | URL, init?: RequestInit) => (seen.push(init ?? {}), base(u, init))) as typeof fetch };
    const q = input({ kind: 'set', setId: 's1' });
    await collect(fetchFiles(deps, q, listFiles(deps, q)));
    expect(seen.map((i) => i.credentials)).toEqual(['same-origin', 'omit']);
  });

  it('retries a file twice on a network failure', async () => {
    const net = fakeNet([pageOf([file(1)])], (_url, attempt) => (attempt < 3 ? new TypeError('reset') : new Response('ok')));
    const q = input({ kind: 'set', setId: 's1' });
    expect(await collect(fetchFiles(net.deps, q, listFiles(net.deps, q)))).toHaveLength(1);
    expect(net.slept).toEqual([...RETRY_DELAYS_MS]);
  });

  it('stops at a file that fails three times, saying where to resume', async () => {
    const net = fakeNet([pageOf([file(1), file(2), file(3)], null)], (url) => (url.includes('p2') ? new TypeError('reset') : new Response('ok')));
    const q = input({ kind: 'set', setId: 's1' });
    const got: string[] = [];
    const error = await (async () => {
      for await (const f of fetchFiles(net.deps, q, listFiles(net.deps, q))) got.push(f.file.photoId);
    })().catch((e: unknown) => e);
    expect(got).toEqual(['p1']);
    expect(error).toBeInstanceOf(DownloadError);
    expect((error as DownloadError).reason).toBe('file');
    expect((error as DownloadError).extra).toMatchObject({ photoId: 'p2', at: { cursor: null, chunk: 0, skip: 1 } });
  });

  it('refreshes an expired URL once by asking for its page again', async () => {
    const fresh = { ...file(2), url: 'https://r2.example/p2?sig=2' };
    const net = fakeNet([pageOf([file(1), file(2)], null), pageOf([file(1), fresh], null)], (url) =>
      url.endsWith('p2?sig=1') ? new Response('expired', { status: 403 }) : new Response('ok'),
    );
    const q = input({ kind: 'all' });
    const out = await collect(fetchFiles(net.deps, q, listFiles(net.deps, q)));
    expect(out.map((f) => f.file.url)).toEqual(['https://r2.example/p1?sig=1', 'https://r2.example/p2?sig=2']);
    expect(out.map((f) => f.at.skip)).toEqual([0, 1]);
    expect(net.calls.filter((c) => c.body !== null)).toHaveLength(2);
  });

  it('a file still refused after its refresh stops the ZIP', async () => {
    const net = fakeNet([pageOf([file(1)]), pageOf([file(1)])], () => new Response('denied', { status: 403 }));
    const q = input({ kind: 'set', setId: 's1' });
    const error = await collect(fetchFiles(net.deps, q, listFiles(net.deps, q))).catch((e: unknown) => e);
    expect((error as DownloadError).reason).toBe('file');
  });

  it('a 404 from storage is not refreshed', async () => {
    const net = fakeNet([pageOf([file(1)])], () => new Response('gone', { status: 404 }));
    const q = input({ kind: 'set', setId: 's1' });
    const error = await collect(fetchFiles(net.deps, q, listFiles(net.deps, q))).catch((e: unknown) => e);
    expect((error as DownloadError).reason).toBe('file');
    expect(net.calls.filter((c) => c.body !== null)).toHaveLength(1);
  });

  it('stopping early stops the listing too', async () => {
    const net = fakeNet([pageOf([file(1), file(2), file(3), file(4)], 'c1')]);
    const q = input({ kind: 'all' });
    for await (const f of fetchFiles(net.deps, q, listFiles(net.deps, q), 2)) if (f.file.photoId === 'p1') break;
    expect(net.calls.filter((c) => c.body !== null)).toHaveLength(1);
  });

  it('START is the first page', () => {
    expect(START).toEqual({ cursor: null, chunk: 0, skip: 0 });
  });
});
