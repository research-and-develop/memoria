import { ascii, concat, startsWith, u32le } from './bytes';
import type { CleanImage } from './png';
import { refuse } from './refusal';
import { cleanExifPayload } from './tiff';

/**
 * A WebP rebuilt from a chunk allow-list (plan p05 D5.6, T5.14), its pixels untouched.
 * - Simple (`VP8 ` or `VP8L` first): the image chunk alone; anything after it is dropped (a simple
 *   WebP cannot carry metadata, so no browser reads it).
 * - Extended (`VP8X` first): VP8X, ICCP, ANIM, ALPH, `VP8 `, `VP8L` kept as they are; ANMF frames kept
 *   with their ALPH and bitstream only; `EXIF` cleaned like a JPEG's (`cleanTiff`); `XMP ` and every
 *   unknown chunk dropped. The VP8X flags then say what is there: EXIF set only when an EXIF chunk
 *   is kept, XMP cleared; the ICC, alpha and animation flags are left alone.
 * Every chunk is written again with its odd-size padding and the RIFF size recomputed; anything after
 * the RIFF is dropped. A second EXIF refuses the file (`location`); broken structure refuses it
 * (`unreadable`). A file with nothing to drop comes back as the same bytes.
 */

export const VP8X_FLAGS = { icc: 0x20, alpha: 0x10, exif: 0x08, xmp: 0x04, animation: 0x02 } as const;
/** Top-level chunks of an extended WebP kept as they are (`EXIF` is edited, `ANMF` rebuilt). */
export const WEBP_KEPT_CHUNKS: ReadonlySet<string> = new Set(['VP8X', 'ICCP', 'ANIM', 'ALPH', 'VP8 ', 'VP8L']);
const FRAME_KEPT_CHUNKS: ReadonlySet<string> = new Set(['ALPH', 'VP8 ', 'VP8L']);
const IMAGE_CHUNKS: ReadonlySet<string> = new Set(['VP8 ', 'VP8L']);
/** An ANMF payload starts with the frame's position, size, duration and flags. */
const ANMF_HEADER = 16;

export type RiffChunk = { fourcc: string; data: Uint8Array };

/** The chunks in `bytes[from, to)`; the last one may miss its pad byte. */
export function riffChunks(bytes: Uint8Array, from: number, to: number, what: string): RiffChunk[] {
  const chunks: RiffChunk[] = [];
  let pos = from;
  while (pos < to) {
    if (pos + 8 > to) return refuse('unreadable', `truncated ${what} chunk`);
    const size = u32le(bytes, pos + 4);
    const dataEnd = pos + 8 + size;
    if (dataEnd > to) return refuse('unreadable', `${what} chunk outside the file`);
    chunks.push({ fourcc: ascii(bytes, pos, 4), data: bytes.subarray(pos + 8, dataEnd) });
    pos = dataEnd + (size % 2);
  }
  return chunks;
}

/** A chunk with its size and, for an odd size, its zero pad byte. */
export function webpChunk(fourcc: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + (data.length % 2));
  for (let i = 0; i < 4; i++) out[i] = fourcc.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

/** `RIFF` <size> `WEBP` <chunks>: the RIFF size counts "WEBP" and the (padded) chunks. */
const riff = (chunks: Uint8Array[]): Uint8Array => webpChunk('RIFF', concat([new Uint8Array([0x57, 0x45, 0x42, 0x50]), ...chunks]));

export function cleanWebp(bytes: Uint8Array): CleanImage {
  if (!startsWith(bytes, 'RIFF') || !startsWith(bytes, 'WEBP', 8)) refuse('unreadable', 'no WebP header');
  const riffEnd = 8 + u32le(bytes, 4);
  if (riffEnd > bytes.length) refuse('unreadable', 'truncated WebP');
  const chunks = riffChunks(bytes, 12, riffEnd, 'WebP');
  const first = chunks[0];
  if (!first) return refuse('unreadable', 'empty WebP');
  const size = webpSize(bytes);
  if (!size) return refuse('unreadable', 'no image size');
  const trailing = riffEnd < bytes.length;

  if (IMAGE_CHUNKS.has(first.fourcc)) {
    const changed = trailing || chunks.length > 1;
    return { bytes: changed ? riff([webpChunk(first.fourcc, first.data)]) : bytes, exif: null, ...size };
  }
  if (first.fourcc !== 'VP8X' || first.data.length < 10) return refuse('unreadable', 'unknown first WebP chunk');

  const kept: Uint8Array[] = [];
  let exif: Uint8Array | null = null;
  let hasImage = false;
  let changed = trailing;
  for (const chunk of chunks.slice(1)) {
    if (chunk.fourcc === 'EXIF') {
      if (exif) refuse('location', 'a second EXIF chunk');
      const clean = cleanExifPayload(chunk.data);
      exif = clean.tiff;
      kept.push(webpChunk('EXIF', clean.bytes));
      changed = true;
    } else if (chunk.fourcc === 'ANMF') {
      const frame = cleanFrame(chunk.data);
      changed ||= frame.changed;
      kept.push(webpChunk('ANMF', frame.data));
      hasImage = true;
    } else if (WEBP_KEPT_CHUNKS.has(chunk.fourcc) && chunk.fourcc !== 'VP8X') {
      kept.push(webpChunk(chunk.fourcc, chunk.data));
      hasImage ||= IMAGE_CHUNKS.has(chunk.fourcc);
    } else {
      changed = true; // XMP, a second VP8X, anything unknown
    }
  }
  if (!hasImage) return refuse('unreadable', 'no image data');

  const flags = first.data[0] ?? 0;
  const newFlags = (flags & ~(VP8X_FLAGS.exif | VP8X_FLAGS.xmp)) | (exif ? VP8X_FLAGS.exif : 0);
  if (!changed && newFlags === flags) return { bytes, exif: null, ...size };
  const vp8x = first.data.slice();
  vp8x[0] = newFlags;
  return { bytes: riff([webpChunk('VP8X', vp8x), ...kept]), exif, ...size };
}

/** An ANMF payload with only its header, ALPH and bitstream. */
function cleanFrame(data: Uint8Array): { data: Uint8Array; changed: boolean } {
  if (data.length < ANMF_HEADER) return refuse('unreadable', 'truncated ANMF');
  const sub = riffChunks(data, ANMF_HEADER, data.length, 'ANMF');
  const kept = sub.filter((c) => FRAME_KEPT_CHUNKS.has(c.fourcc));
  if (!kept.some((c) => IMAGE_CHUNKS.has(c.fourcc))) return refuse('unreadable', 'ANMF without a bitstream');
  const changed = kept.length !== sub.length;
  return { data: changed ? concat([data.subarray(0, ANMF_HEADER), ...kept.map((c) => webpChunk(c.fourcc, c.data))]) : data, changed };
}

const u24le = (b: Uint8Array, at: number) => ((b[at + 2] ?? 0) << 16) | ((b[at + 1] ?? 0) << 8) | (b[at] ?? 0);

/** The canvas size of a WebP from its first chunk: VP8X, VP8 (lossy) or VP8L (lossless). */
export function webpSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!startsWith(bytes, 'RIFF') || !startsWith(bytes, 'WEBP', 8) || bytes.length < 30) return null;
  const chunk = ascii(bytes, 12, 4);
  const data = 20;
  if (chunk === 'VP8X') return { width: u24le(bytes, data + 4) + 1, height: u24le(bytes, data + 7) + 1 };
  if (chunk === 'VP8L') {
    if (bytes[data] !== 0x2f) return null;
    const bits = u32le(bytes, data + 1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ') {
    if (bytes[data + 3] !== 0x9d || bytes[data + 4] !== 0x01 || bytes[data + 5] !== 0x2a) return null;
    const width = ((bytes[data + 6] ?? 0) | ((bytes[data + 7] ?? 0) << 8)) & 0x3fff;
    const height = ((bytes[data + 8] ?? 0) | ((bytes[data + 9] ?? 0) << 8)) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}
