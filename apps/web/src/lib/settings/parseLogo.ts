/**
 * The studio's logo (plan p04 T4.8, D4.17): two optional images, one for light backgrounds and one
 * for dark, uploaded like the watermark (mint → PUT → `head()`). Pure and import-free: the branding
 * parser, the routes, the form, `worker.ts` (the gallery header) and the relay (the email layout)
 * share it.
 */
export const LOGO_IMAGE_TYPES = ['image/png', 'image/webp'] as const;
export type LogoImageType = (typeof LOGO_IMAGE_TYPES)[number];
export const LOGO_EXTENSIONS: Record<LogoImageType, string> = { 'image/png': 'png', 'image/webp': 'webp' };
export const LOGO_MAX_BYTES = 1024 * 1024;
export const LOGO_MAX_PX = 2000;
export const LOGO_SLOTS = ['light', 'dark'] as const;
export type LogoSlot = (typeof LOGO_SLOTS)[number];

/** Server-generated keys only (never a filename): `branding/logos/<uuid>.<png|webp>`. */
export const LOGO_KEY_RE = /^branding\/logos\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|webp)$/;

export type LogoRef = { key: string; width: number; height: number; contentType: LogoImageType };
/** `light`: for light backgrounds; `dark`: for dark ones. One alone is used on both (`logoFor`). */
export type BrandingLogo = Record<LogoSlot, LogoRef | null>;

export const NO_LOGO: BrandingLogo = Object.freeze({ light: null, dark: null }) as BrandingLogo;

export const isLogoImageType = (value: unknown): value is LogoImageType => typeof value === 'string' && (LOGO_IMAGE_TYPES as readonly string[]).includes(value);

const isSide = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= LOGO_MAX_PX;

/** One logo image: null when absent, `'invalid'` when it is not a logo this app uploaded. */
export function parseLogoRef(value: unknown): LogoRef | null | 'invalid' {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return 'invalid';
  const v = value as Record<string, unknown>;
  if (!isLogoImageType(v.contentType)) return 'invalid';
  if (typeof v.key !== 'string' || !LOGO_KEY_RE.test(v.key) || !v.key.endsWith(`.${LOGO_EXTENSIONS[v.contentType]}`)) return 'invalid';
  if (!isSide(v.width) || !isSide(v.height)) return 'invalid';
  return { key: v.key, width: v.width, height: v.height, contentType: v.contentType };
}

/**
 * Both slots. `stored`: a saved row is being read, and a slot that is not a valid logo reads as none
 * (a logo never breaks the branding or a gallery); typed input with one is refused.
 */
export function parseBrandingLogo(value: unknown, opts: { stored?: boolean } = {}): { ok: true; value: BrandingLogo } | { ok: false; message: string } {
  if (value === null || value === undefined) return { ok: true, value: { ...NO_LOGO } };
  const input = typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (!input) return opts.stored ? { ok: true, value: { ...NO_LOGO } } : { ok: false, message: 'The logo could not be read. Choose the image again.' };
  const logo: BrandingLogo = { ...NO_LOGO };
  for (const slot of LOGO_SLOTS) {
    const ref = parseLogoRef(input[slot]);
    if (ref === 'invalid') {
      if (!opts.stored) return { ok: false, message: 'The logo could not be read. Choose the image again.' };
      continue;
    }
    logo[slot] = ref;
  }
  return { ok: true, value: logo };
}

/** The logo to show on a background: its own slot, else the other one, else none. */
export function logoFor(logo: BrandingLogo, background: LogoSlot): LogoRef | null {
  return logo[background] ?? logo[background === 'light' ? 'dark' : 'light'];
}

/** The logo's public URL from the media base (an origin, no trailing slash) and its checked key. */
export function logoUrl(mediaBaseUrl: string | null, ref: LogoRef | null): string | null {
  return mediaBaseUrl && ref && LOGO_KEY_RE.test(ref.key) ? `${mediaBaseUrl}/${ref.key}` : null;
}
