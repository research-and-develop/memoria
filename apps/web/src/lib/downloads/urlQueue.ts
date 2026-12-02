/**
 * The browser side of `POST /g/<slug>/download` (plan p09 D9.5, D9.8): asks for ≤ 40 presigned URLs at
 * a time, following the answer's cursor, and fetches each URL from storage, at most 3 in flight and in
 * order. Pure apart from the injected `fetch` and `sleep` (tests drive both); import-free.
 *
 * - A refused page is a `DownloadError` whose `reason` tells the caller which dialog to open
 *   (identify, more about you, the PIN) or what to say. The caller retries it once after the dialog.
 * - A network failure (or a 5xx) is retried twice, for a page and for a file.
 * - A presigned URL lives 15 minutes. One that has expired before its turn (a slow connection) is
 *   refreshed by asking for its page again, once per file.
 * - Every listed file carries where it came from (`Resume`), so *Retry* continues from that file.
 */

export const DOWNLOAD_BATCH = 40;
export const FETCH_CONCURRENCY = 3;
export const RETRY_DELAYS_MS = [1000, 4000] as const;

export type DownloadSize = 'web' | 'full';
export type DownloadScope =
  | { kind: 'all' }
  | { kind: 'set'; setId: string }
  | { kind: 'favourites' }
  | { kind: 'single'; photoIds: readonly string[] };

/** One file of the answer: `name` is ready to save (the server builds it), `bytes` may be unknown. */
export type DownloadFile = { photoId: string; setId: string | null; name: string; bytes: number | null; url: string };

/** Where a listed file came from: the page's cursor (or id chunk) and its index in that page. */
export type Resume = { cursor: string | null; chunk: number; skip: number };
export const START: Resume = { cursor: null, chunk: 0, skip: 0 };

/** A listed file: where it came from (`at`) and where the file after it comes from (`after`). */
export type Listed = { file: DownloadFile; at: Resume; after: Resume };

export type DownloadFailure =
  | 'identify' // 401 NOT_IDENTIFIED: no or a bad mp_ cookie
  | 'identify-more' // 403 IDENTITY_REQUIRED: the gallery now asks for more (an email)
  | 'pin' // 403 PIN_REQUIRED
  | 'locked' // 401 GALLERY_LOCKED: the password cookie is gone; reload
  | 'gone' // 404: the gallery is no longer there; reload
  | 'not-allowed' // 403 DOWNLOAD_NOT_ALLOWED
  | 'rate-limited' // 429
  | 'network' // offline, a 5xx
  | 'file' // a file could not be fetched from storage
  | 'failed'; // anything else (a 400, a malformed answer)

export class DownloadError extends Error {
  constructor(
    readonly reason: DownloadFailure,
    message: string,
    readonly extra: { retryAfterSeconds?: number; photoId?: string; at?: Resume } = {},
  ) {
    super(message);
    this.name = 'DownloadError';
  }
}

export type QueueDeps = {
  fetch: typeof fetch;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
};

export type QueueInput = {
  slug: string;
  /** The browser's uuid for this action: one `download_events` row across all its requests. */
  action: string;
  size: DownloadSize;
  scope: DownloadScope;
  signal?: AbortSignal;
};

type Envelope = { data?: unknown; errorCode?: string; details?: { message?: string; retryAfterSeconds?: number } };

const FALLBACK = 'The download could not start. Try again.';
const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parseFile(v: unknown): DownloadFile | null {
  if (!isRecord(v)) return null;
  const { photoId, setId, name, bytes, url } = v;
  if (typeof photoId !== 'string' || typeof name !== 'string' || name === '' || typeof url !== 'string' || url === '') return null;
  if (setId !== undefined && setId !== null && typeof setId !== 'string') return null;
  if (bytes !== null && bytes !== undefined && (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0)) return null;
  return { photoId, setId: typeof setId === 'string' ? setId : null, name, bytes: typeof bytes === 'number' ? bytes : null, url };
}

/** The answer's `{ files, next }`, or null when it is not that shape. */
export function parsePage(data: unknown): { files: DownloadFile[]; next: string | null } | null {
  if (!isRecord(data) || !Array.isArray(data.files)) return null;
  const next = data.next;
  if (next !== null && (typeof next !== 'string' || next === '')) return null;
  const files = data.files.map(parseFile);
  return files.every((f): f is DownloadFile => f !== null) ? { files, next } : null;
}

function retryAfter(res: Response, body: Envelope): number | undefined {
  const header = Number(res.headers.get('Retry-After'));
  if (Number.isFinite(header) && header > 0) return header;
  const detail = body.details?.retryAfterSeconds;
  return typeof detail === 'number' && detail > 0 ? detail : undefined;
}

/** What a refused page means for the browser. */
export function failureOf(status: number, errorCode: string | undefined): DownloadFailure {
  if (status === 401) return errorCode === 'GALLERY_LOCKED' ? 'locked' : errorCode === 'NOT_IDENTIFIED' ? 'identify' : 'failed';
  if (status === 403) {
    if (errorCode === 'PIN_REQUIRED') return 'pin';
    if (errorCode === 'IDENTITY_REQUIRED') return 'identify-more';
    if (errorCode === 'DOWNLOAD_NOT_ALLOWED') return 'not-allowed';
    return 'failed';
  }
  if (status === 404) return 'gone';
  if (status === 429) return 'rate-limited';
  if (status >= 500) return 'network';
  return 'failed';
}

/** The JSON body of one page request (only the fields the route knows: it refuses unknown ones). */
export function pageBody(input: QueueInput, at: Pick<Resume, 'cursor' | 'chunk'>): Record<string, unknown> {
  const { action, size, scope } = input;
  // The visitor's favourites (T9.6) walk the gallery like `all`: the server reads their list.
  if (scope.kind === 'all' || scope.kind === 'favourites') return { action, kind: scope.kind, size, ...(at.cursor === null ? {} : { cursor: at.cursor }) };
  if (scope.kind === 'set') return { action, kind: 'set', size, setId: scope.setId, ...(at.cursor === null ? {} : { cursor: at.cursor }) };
  return { action, kind: 'single', size, photoIds: scope.photoIds.slice(at.chunk * DOWNLOAD_BATCH, (at.chunk + 1) * DOWNLOAD_BATCH) };
}

/** Retries `run` on a `network` failure after each of `RETRY_DELAYS_MS`; any other failure is final. */
async function withRetries<T>(deps: QueueDeps, signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      const delay = RETRY_DELAYS_MS[attempt];
      if (!(e instanceof DownloadError) || e.reason !== 'network' || delay === undefined) throw e;
      await deps.sleep(delay, signal);
    }
  }
}

/** One page of URLs: `POST /g/<slug>/download`, retried on network failures. */
export function requestPage(deps: QueueDeps, input: QueueInput, at: Pick<Resume, 'cursor' | 'chunk'>) {
  return withRetries(deps, input.signal, async () => {
    let res: Response;
    try {
      res = await deps.fetch(`/g/${encodeURIComponent(input.slug)}/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pageBody(input, at)),
        credentials: 'same-origin',
        signal: input.signal,
      });
    } catch (e) {
      if (isAbort(e)) throw e;
      throw new DownloadError('network', 'You seem to be offline.');
    }
    const body = (await res.json().catch(() => ({}))) as Envelope;
    if (res.status === 200) {
      const page = parsePage(body.data);
      if (page) return page;
      throw new DownloadError('failed', FALLBACK);
    }
    const reason = failureOf(res.status, body.errorCode);
    throw new DownloadError(reason, body.details?.message ?? FALLBACK, { retryAfterSeconds: reason === 'rate-limited' ? retryAfter(res, body) : undefined });
  });
}

/** True when the scope pages by id chunks (single) rather than by the route's cursor (all, set, favourites). */
const byIds = (scope: DownloadScope): scope is Extract<DownloadScope, { photoIds: readonly string[] }> => 'photoIds' in scope;

/**
 * Every file of the action, in order, from `from` on (a *Retry* passes the failed file's `at`). A page
 * may be empty at a set boundary, so only `next === null` ends a cursor scope.
 */
export async function* listFiles(deps: QueueDeps, input: QueueInput, from: Resume = START): AsyncGenerator<Listed> {
  const { scope } = input;
  const chunks = byIds(scope) ? Math.ceil(scope.photoIds.length / DOWNLOAD_BATCH) : Infinity;
  let at: Pick<Resume, 'cursor' | 'chunk'> = { cursor: from.cursor, chunk: from.chunk };
  let skip = from.skip;
  while (at.chunk < chunks) {
    const page = await requestPage(deps, input, at);
    const following: Resume = byIds(scope) ? { cursor: null, chunk: at.chunk + 1, skip: 0 } : { cursor: page.next, chunk: 0, skip: 0 };
    for (let i = skip; i < page.files.length; i++) {
      const after = i + 1 < page.files.length ? { ...at, skip: i + 1 } : following;
      yield { file: page.files[i] as DownloadFile, at: { ...at, skip: i }, after };
    }
    skip = 0;
    if (!byIds(scope) && page.next === null) return;
    at = following;
  }
}

/** A fresh URL for a listed file whose URL expired: its page asked again. Null when it is gone. */
export async function refreshUrl(deps: QueueDeps, input: QueueInput, listed: Listed): Promise<DownloadFile | null> {
  const page = await requestPage(deps, input, listed.at);
  return page.files.find((f) => f.photoId === listed.file.photoId) ?? null;
}

/** A fetched file: its bytes, whole (a dropped connection mid-body is retried like any other). */
export type Fetched<T extends Listed = Listed> = T & { blob: Blob; lastModified: Date | undefined };

/** R2 answers an expired presigned GET with 403 (400 for a malformed one after a clock skew). */
const expired = (status: number) => status === 403 || status === 400;

function lastModifiedOf(res: Response): Date | undefined {
  const header = res.headers.get('Last-Modified');
  const date = header ? new Date(header) : null;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
}

/**
 * One file from storage, read whole into a `Blob` (large ones live on disk in Chrome and Firefox):
 * network failures (also mid-body) retried twice, an expired URL refreshed once.
 */
async function fetchOne<T extends Listed>(deps: QueueDeps, input: QueueInput, listed: T): Promise<Fetched<T>> {
  let current = listed;
  let refreshed = false;
  const fail = () => new DownloadError('file', 'A photo could not be downloaded.', { photoId: listed.file.photoId, at: listed.at });
  for (;;) {
    const got = await withRetries(deps, input.signal, async () => {
      try {
        const r = await deps.fetch(current.file.url, { credentials: 'omit', signal: input.signal });
        if (r.status >= 500) throw new DownloadError('network', 'Storage did not answer.');
        if (!r.ok) return { status: r.status, blob: null, lastModified: undefined };
        return { status: r.status, blob: await r.blob(), lastModified: lastModifiedOf(r) };
      } catch (e) {
        if (isAbort(e) || e instanceof DownloadError) throw e;
        throw new DownloadError('network', 'You seem to be offline.');
      }
    }).catch((e: unknown) => {
      throw e instanceof DownloadError && e.reason === 'network' ? fail() : e;
    });
    if (got.blob) return { ...current, blob: got.blob, lastModified: got.lastModified };
    if (!expired(got.status) || refreshed) throw fail();
    refreshed = true;
    const file = await refreshUrl(deps, input, current);
    if (!file) throw fail();
    current = { ...current, file };
  }
}

/**
 * The listed files with their bytes, in order, at most `concurrency` fetches started ahead. A failed
 * file stops the stream at that file. A refused page stops it after the files already started, so
 * none of them is fetched twice.
 */
export async function* fetchFiles<T extends Listed>(
  deps: QueueDeps,
  input: QueueInput,
  listed: AsyncIterable<T>,
  concurrency = FETCH_CONCURRENCY,
): AsyncGenerator<Fetched<T>> {
  const window: Promise<Fetched<T>>[] = [];
  const source = listed[Symbol.asyncIterator]();
  let done = false;
  let refused: { error: unknown } | null = null;
  try {
    for (;;) {
      while (!done && window.length < concurrency) {
        let next: IteratorResult<T>;
        try {
          next = await source.next();
        } catch (error) {
          if (isAbort(error)) throw error;
          refused = { error };
          done = true;
          break;
        }
        if (next.done) done = true;
        else {
          const pending = fetchOne(deps, input, next.value);
          pending.catch(() => {}); // awaited in turn below; no unhandled rejection meanwhile
          window.push(pending);
        }
      }
      const head = window.shift();
      if (!head) {
        if (refused) throw refused.error;
        return;
      }
      yield await head;
    }
  } finally {
    if (!done) await source.return?.(undefined);
  }
}
