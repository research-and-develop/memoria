import { ascii, concat, crc32, startsWith, u32be } from './bytes';
import { refuse } from './refusal';
import { cleanExifPayload } from './tiff';

/**
 * A PNG rebuilt from a chunk allow-list (plan p05 D5.6, T5.14), its pixels untouched: the image
 * (IHDR, PLTE, IDAT, IEND), transparency, colour and display (tRNS, gAMA, cHRM, sRGB, iCCP, sBIT,
 * cICP, mDCV/cLLI, bKGD, pHYs) and APNG's animation (acTL, fcTL, fdAT) are kept as they are; `eXIf` is
 * cleaned like a JPEG's EXIF (`cleanTiff`) and gets a new CRC; everything else is dropped — `tEXt`,
 * `zTXt` and `iTXt` (XMP, ImageMagick's "Raw profile type …" blocks, comments), `tIME`, signatures,
 * content credentials, private chunks — with anything after IEND.
 *
 * Every chunk's CRC is checked first: a damaged file is refused (`unreadable`), never half-edited.
 * A second `eXIf` refuses it (`location`), and so does an unknown critical chunk (`unreadable`: no
 * browser could draw it). A file with nothing to drop comes back as the same bytes.
 */

export const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n';

export const PNG_KEPT_CHUNKS: ReadonlySet<string> = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'sBIT',
  'cICP',
  'mDCV',
  'cLLI',
  'mDCv', // the draft spellings of mDCV and cLLI
  'cLLi',
  'bKGD',
  'pHYs',
  'acTL',
  'fcTL',
  'fdAT',
]);

/** One chunk: `[start, end)` covers its length, type, data and CRC. */
export type PngChunk = { type: string; start: number; end: number };
export type CleanImage = { bytes: Uint8Array; /** the cleaned TIFF block, for `readExif` */ exif: Uint8Array | null; width: number; height: number };

const CHUNK_TYPE_RE = /^[A-Za-z]{4}$/;
/** A critical chunk's first letter is upper case (PNG's "ancillary bit" is clear). */
const isCritical = (type: string) => type.charCodeAt(0) < 0x61;

/** The chunks from the signature to IEND, every CRC checked. Throws `MetadataRefusal('unreadable')`. */
export function parsePng(bytes: Uint8Array): PngChunk[] {
  if (!startsWith(bytes, PNG_SIGNATURE)) refuse('unreadable', 'no PNG signature');
  const chunks: PngChunk[] = [];
  let pos = PNG_SIGNATURE.length;
  for (;;) {
    if (pos + 12 > bytes.length) return refuse('unreadable', 'truncated PNG');
    const length = u32be(bytes, pos);
    const type = ascii(bytes, pos + 4, 4);
    if (!CHUNK_TYPE_RE.test(type)) return refuse('unreadable', `PNG chunk type at ${pos}`);
    const end = pos + 12 + length;
    if (length > 0x7fffffff || end > bytes.length) return refuse('unreadable', `PNG chunk ${type} outside the file`);
    if (crc32(bytes.subarray(pos + 4, end - 4)) !== u32be(bytes, end - 4)) return refuse('unreadable', `PNG chunk ${type}: bad CRC`);
    chunks.push({ type, start: pos, end });
    if (type === 'IEND') return chunks;
    pos = end;
  }
}

/** A chunk with its length and CRC. */
export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function cleanPng(bytes: Uint8Array): CleanImage {
  const chunks = parsePng(bytes);
  if (chunks[0]?.type !== 'IHDR' || chunks[0].end - chunks[0].start !== 25) refuse('unreadable', 'IHDR is not the first chunk');
  if (!chunks.some((c) => c.type === 'IDAT')) refuse('unreadable', 'no IDAT');
  const size = pngSize(bytes);
  if (!size) return refuse('unreadable', 'no image size');

  const parts: Uint8Array[] = [bytes.subarray(0, PNG_SIGNATURE.length)];
  let exif: Uint8Array | null = null;
  let changed = (chunks.at(-1)?.end ?? 0) !== bytes.length; // anything after IEND is dropped
  for (const chunk of chunks) {
    const raw = bytes.subarray(chunk.start, chunk.end);
    if (chunk.type === 'eXIf') {
      if (exif) refuse('location', 'a second eXIf chunk');
      const clean = cleanExifPayload(raw.subarray(8, raw.length - 4));
      exif = clean.tiff;
      parts.push(pngChunk('eXIf', clean.bytes));
      changed = true;
    } else if (PNG_KEPT_CHUNKS.has(chunk.type)) {
      parts.push(raw);
    } else if (isCritical(chunk.type)) {
      refuse('unreadable', `unknown critical chunk ${chunk.type}`);
    } else {
      changed = true;
    }
  }
  return { bytes: changed ? concat(parts) : bytes, exif, ...size };
}

/** The size in a PNG's IHDR (the first chunk). */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!startsWith(bytes, PNG_SIGNATURE) || !startsWith(bytes, 'IHDR', 12) || bytes.length < 24) return null;
  const width = u32be(bytes, 16);
  const height = u32be(bytes, 20);
  return width > 0 && height > 0 ? { width, height } : null;
}
