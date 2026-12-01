/**
 * Where a browser ZIP goes and how it is cut (plan p09 D9.8): pure, import-free (the browser runs it).
 * With `showSaveFilePicker` (Chromium on a desktop) the ZIP streams to one file of any size. Elsewhere
 * each part is a `Blob` in memory, so a part stays ≤ 500 MB, or ≤ 200 MB on a phone.
 */

export const MB = 1024 * 1024;
export const PART_BYTES_DESKTOP = 500 * MB;
export const PART_BYTES_PHONE = 200 * MB;
/** A file whose size the URL answer does not know is planned at this size (a web copy is ≈ 1 MB). */
export const UNKNOWN_FILE_BYTES = 2 * MB;
/** A phone: a touch screen whose short side is below a tablet's. */
export const PHONE_SHORT_SIDE_PX = 768;

export type ZipMode = 'stream' | 'parts';

export type ZipDevice = {
  /** `typeof window.showSaveFilePicker === 'function'` */
  savePicker: boolean;
  /** `navigator.maxTouchPoints` */
  maxTouchPoints: number;
  /** `Math.min(screen.width, screen.height)` in CSS px */
  shortSide: number;
};

export const isPhone = (d: ZipDevice) => d.maxTouchPoints > 0 && d.shortSide < PHONE_SHORT_SIDE_PX;

/** One streamed file where the browser can write to disk; parts everywhere else. */
export const zipMode = (d: ZipDevice): ZipMode => (d.savePicker && !isPhone(d) ? 'stream' : 'parts');

export const partLimit = (d: ZipDevice) => (isPhone(d) ? PART_BYTES_PHONE : PART_BYTES_DESKTOP);

/**
 * What one STORE entry adds to an archive besides its bytes: the local header (30 + path), the data
 * descriptor (≤ 24 with ZIP64) and the central directory record (46 + path + ≤ 28 of ZIP64 extra).
 */
export const entryOverhead = (pathBytes: number) => 128 + 2 * pathBytes;

/** The bytes a file is planned at: its size from the URL answer, else `UNKNOWN_FILE_BYTES`. */
export const plannedBytes = (bytes: number | null) => (bytes !== null && Number.isFinite(bytes) && bytes >= 0 ? bytes : UNKNOWN_FILE_BYTES);

/**
 * Whether a file of `size` bytes starts a new part, given `used` bytes and `count` files in the current
 * part. A part always takes its first file, so a file larger than a part gets a part of its own.
 */
export const startsNewPart = (used: number, count: number, size: number, limit: number) => count > 0 && used + size > limit;

/** Files (their planned sizes, in order) grouped into parts: the indices of each part's files. */
export function planParts(sizes: readonly number[], limit: number): number[][] {
  const parts: number[][] = [];
  let current: number[] = [];
  let used = 0;
  sizes.forEach((size, i) => {
    if (startsNewPart(used, current.length, size, limit)) {
      parts.push(current);
      current = [];
      used = 0;
    }
    current.push(i);
    used += size;
  });
  if (current.length > 0) parts.push(current);
  return parts;
}

/** How many parts a ZIP of `totalBytes` will take, said before it starts ("3 parts of ≤ 200 MB"). */
export const estimateParts = (totalBytes: number, limit: number) => Math.max(1, Math.ceil(totalBytes / limit));
