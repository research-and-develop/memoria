import 'server-only';

import { blobUrls, type SignedUpload } from '@repo/platform/blobUrls';
import { getPlatform } from '@repo/platform/current';

import { LOGO_EXTENSIONS, LOGO_MAX_BYTES, LOGO_SLOTS, type BrandingLogo, type LogoImageType, type LogoRef, type LogoSlot } from './parseLogo';
import { watermarkImageUrl } from './watermark';

const UPLOAD_EXPIRY_SECONDS = 600;

/** A key for a new logo image (server-generated: never from a filename). */
export function newLogoKey(contentType: LogoImageType): string {
  return `branding/logos/${crypto.randomUUID()}.${LOGO_EXTENSIONS[contentType]}`;
}

/** Mint the presigned PUT (or the development route URL) for a new logo image. */
export async function mintLogoUpload(contentType: LogoImageType, size: number): Promise<{ key: string; upload: SignedUpload }> {
  const key = newLogoKey(contentType);
  const upload = await blobUrls(getPlatform().config()).uploadUrl(key, { contentType, size, expiresInSeconds: UPLOAD_EXPIRY_SECONDS });
  return { key, upload };
}

/**
 * The stored object behind a logo the browser says it uploaded: it must exist, with the declared type
 * and at most 1 MB (a presigned PUT cannot enforce the size; AGENTS.md → Media).
 */
export async function checkLogoUpload(ref: LogoRef): Promise<'ok' | 'missing' | 'invalid'> {
  const meta = await getPlatform().blobs().head(ref.key);
  if (!meta) return 'missing';
  if (meta.contentType !== ref.contentType || meta.size > LOGO_MAX_BYTES) return 'invalid';
  return 'ok';
}

/** The slots whose image is new in `after` (an unchanged or removed one needs no check). */
export function newLogoSlots(before: BrandingLogo, after: BrandingLogo): LogoSlot[] {
  return LOGO_SLOTS.filter((slot) => after[slot] !== null && after[slot]?.key !== before[slot]?.key);
}

/**
 * Where the admin loads each logo from (the Branding screen's previews): the public media domain, or
 * the development read route locally (D4.14's rule, shared with the watermark). Never a presigned GET.
 */
export async function logoImageUrls(logo: BrandingLogo): Promise<Record<LogoSlot, string | null>> {
  const [light, dark] = await Promise.all(LOGO_SLOTS.map((slot) => (logo[slot] ? watermarkImageUrl(logo[slot].key) : Promise.resolve(null))));
  return { light: light ?? null, dark: dark ?? null };
}
