/**
 * The request of `POST /g/<slug>/download` (plan p09 D9.5): pure and import-free, reached by `worker.ts`.
 *
 * - `parseDownloadRequest(text)`: the body, ≤ 4 KB, exactly these keys:
 *   - `{ action, kind: 'single', size, photoIds: [id] }`: one photo;
 *   - `{ action, kind: 'set', size, setId, cursor? }`: the next page of a set, in its order;
 *   - `{ action, kind: 'all', size, cursor? }`: the next page of the gallery, set by set (position order);
 *   - `{ action, kind: 'favourites', size, cursor? }` (M2, T9.6): the same walk, only the photos in the
 *     visitor's own favourites list (read by the server, never sent by the browser).
 *   `action` is the browser's uuid v4 for the whole download (one `download_events` row, D9.7); ids are
 *   lower-case UUIDs. Anything else → 400.
 * - The cursor is opaque to the browser: base64url of `<setId>|<last sort_key>`. A page never spans two
 *   sets, so a page at a set's end may be short (even empty): the browser follows `next` until null.
 * - `downloadFileName(photo, size)`: the name the browser saves (the URL's `Content-Disposition` carries
 *   the same): full = the photographer's filename; web = `<stem>-web.<display ext>`. Path separators,
 *   control and bidi characters are removed; ZIP folder names and duplicates are the browser's (zipNames).
 */
export const DOWNLOAD_BATCH = 40;
export const DOWNLOAD_MAX_BYTES = 4 * 1024;

export type DownloadKind = 'single' | 'set' | 'all' | 'favourites';
export type DownloadSize = 'web' | 'full';
export type DownloadCursor = { setId: string; afterSortKey: string };

export type DownloadRequest =
  | { action: string; kind: 'single'; size: DownloadSize; photoId: string }
  | { action: string; kind: 'set'; size: DownloadSize; setId: string; cursor: DownloadCursor | null }
  | { action: string; kind: 'all'; size: DownloadSize; cursor: DownloadCursor | null }
  | { action: string; kind: 'favourites'; size: DownloadSize; cursor: DownloadCursor | null };

export type ParseDownloadResult = { ok: true; request: DownloadRequest } | { ok: false; message: string };

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACTION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const isId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** `required` must all be there; nothing outside `required` + `optional`. */
function keysOk(o: Record<string, unknown>, required: string[], optional: string[] = []): boolean {
  const allowed = new Set([...required, ...optional]);
  return required.every((k) => k in o) && Object.keys(o).every((k) => allowed.has(k));
}

/** The longest `sort_key` (`ck_photos_keys`): a cursor holding more is not ours. */
const SORT_KEY_MAX = 200;

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null;
  try {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export function encodeCursor(cursor: DownloadCursor): string {
  return toBase64Url(`${cursor.setId}|${cursor.afterSortKey}`);
}

export function decodeCursor(value: unknown): DownloadCursor | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 400) return null;
  const text = fromBase64Url(value);
  if (text === null) return null;
  const bar = text.indexOf('|');
  const setId = text.slice(0, bar);
  const afterSortKey = text.slice(bar + 1);
  if (bar < 0 || !isId(setId) || afterSortKey.length > SORT_KEY_MAX) return null;
  return { setId, afterSortKey };
}

const invalid = (message: string): ParseDownloadResult => ({ ok: false, message });

export function parseDownloadRequest(text: string): ParseDownloadResult {
  if (new TextEncoder().encode(text).length > DOWNLOAD_MAX_BYTES) return invalid('The request is too large.');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return invalid('The request could not be read.');
  }
  if (!isRecord(body)) return invalid('The request could not be read.');
  if (typeof body.action !== 'string' || !ACTION_RE.test(body.action)) return invalid('The download needs an id.');
  if (body.size !== 'web' && body.size !== 'full') return invalid('Choose a size.');
  const { action, size } = body as { action: string; size: DownloadSize };

  switch (body.kind) {
    case 'single': {
      if (!keysOk(body, ['action', 'kind', 'size', 'photoIds'])) return invalid('The request could not be read.');
      const ids = body.photoIds;
      if (!Array.isArray(ids) || ids.length !== 1 || !isId(ids[0])) return invalid('Choose one photo.');
      return { ok: true, request: { action, kind: 'single', size, photoId: ids[0] } };
    }
    case 'set': {
      if (!keysOk(body, ['action', 'kind', 'size', 'setId'], ['cursor']) || !isId(body.setId)) return invalid('Choose a set.');
      const cursor = body.cursor === undefined || body.cursor === null ? null : decodeCursor(body.cursor);
      if (body.cursor !== undefined && body.cursor !== null && (!cursor || cursor.setId !== body.setId)) return invalid('The download cannot continue. Start it again.');
      return { ok: true, request: { action, kind: 'set', size, setId: body.setId, cursor } };
    }
    case 'all':
    case 'favourites': {
      const kind = body.kind;
      if (!keysOk(body, ['action', 'kind', 'size'], ['cursor'])) return invalid('The request could not be read.');
      const cursor = body.cursor === undefined || body.cursor === null ? null : decodeCursor(body.cursor);
      if (body.cursor !== undefined && body.cursor !== null && !cursor) return invalid('The download cannot continue. Start it again.');
      return { ok: true, request: { action, kind, size, cursor } };
    }
    default:
      return invalid('The request could not be read.');
  }
}

/** Control, format (bidi, zero-width) and path characters never reach a saved name. */
const UNSAFE = /[\p{Cc}\p{Cf}/\\]/gu;

function clean(name: string): string {
  return name.normalize('NFC').replace(UNSAFE, '').trim();
}

/** The saved file's name (D9.5, *Done when*): the original filename, or `<stem>-web.<ext>`. */
export function downloadFileName(photo: { filename: string; ext: string }, size: DownloadSize): string {
  const filename = clean(photo.filename) || 'photo';
  if (size === 'full') return filename;
  const dot = filename.lastIndexOf('.');
  const stem = (dot > 0 ? filename.slice(0, dot) : filename).trim() || 'photo';
  return `${stem}-web.${photo.ext}`;
}
