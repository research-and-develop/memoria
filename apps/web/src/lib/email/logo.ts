import { blobUrls } from '@repo/platform/blobUrls';
import type { Config } from '@repo/platform/ports';

import { logoFor, type BrandingLogo } from '@/lib/settings/parseLogo';

import type { EmailLogo } from './types';

/** The most an email header gives a logo (plan p04 T4.8, D4.17). */
export const EMAIL_LOGO_MAX = { width: 160, height: 48 } as const;

/**
 * The logo an email shows: the one for light backgrounds (emails are light), else the dark one, from
 * the public media domain (`blobUrls(…).publicUrl`, which checks the key), sized to fit 160 × 48.
 * Null without a logo or without a public media domain: the header then shows the studio name, never a
 * broken image. Pure apart from the config it is given; relay-safe.
 */
export function emailLogo(logo: BrandingLogo, config: Config): EmailLogo | null {
  const ref = logoFor(logo, 'light');
  if (!ref) return null;
  let src: string | null;
  try {
    src = blobUrls(config).publicUrl(ref.key);
  } catch {
    return null;
  }
  if (!src) return null;
  const scale = Math.min(EMAIL_LOGO_MAX.width / ref.width, EMAIL_LOGO_MAX.height / ref.height, 1);
  return { src, width: Math.max(1, Math.round(ref.width * scale)), height: Math.max(1, Math.round(ref.height * scale)) };
}
