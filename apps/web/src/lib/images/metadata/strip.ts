import type { MediaType } from '@repo/platform/media';

import { cleanJpeg } from './jpeg';
import { cleanPng } from './png';
import { NO_EXIF, readExif, type ExifInfo } from './read';
import { MetadataRefusal, type RefusalReason } from './refusal';
import { cleanWebp } from './webp';

/**
 * Edit or refuse (plan p05 D5.6, T5.14): the original as it will be stored — a JPEG, PNG or WebP
 * rebuilt without its location (unchanged when there is nothing to remove) — or the reason it is
 * refused. Pure (bytes in, bytes out); runs in the upload worker. Anything unexpected refuses: a bug
 * in an editor must never let a location through.
 */
export type StripResult =
  | { ok: true; bytes: Uint8Array; /** stored (unrotated) size */ width: number; height: number; exif: ExifInfo }
  | { ok: false; reason: RefusalReason; detail: string };

const EDITORS = { 'image/jpeg': cleanJpeg, 'image/png': cleanPng, 'image/webp': cleanWebp } as const;

export function stripMetadata(bytes: Uint8Array, type: MediaType): StripResult {
  try {
    const clean = EDITORS[type](bytes);
    return { ok: true, bytes: clean.bytes, width: clean.width, height: clean.height, exif: clean.exif ? readExif(clean.exif) : NO_EXIF };
  } catch (error) {
    if (error instanceof MetadataRefusal) return { ok: false, reason: error.reason, detail: error.detail };
    return { ok: false, reason: 'location', detail: `unexpected: ${error instanceof Error ? error.name : 'error'}` };
  }
}
