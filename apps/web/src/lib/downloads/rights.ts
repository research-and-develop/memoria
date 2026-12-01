/**
 * What a visitor may download (plan p09 D9.2): ONE pure function, used by `worker.ts` (the view and the
 * URL route), the Next PIN route and the manager's preview, so the view never offers what the route
 * refuses. IMPORT-FREE (no import at all): the edge, Next and the browser all reach it.
 *
 * - `off` → nothing. `web` → the web-size copy (the display copy, D9.3).
 * - `full` → web and full on a SHARING gallery; web only on a selection gallery: **a selection gallery
 *   never yields an original**, in any mode (index → Image quality).
 * - `after` → nothing on a selection gallery; web and full once the purpose is sharing (Phase 8's
 *   delivery switches it; open question 1: *After delivery*).
 * - A draft, a deleted or expired gallery, or a visitor without access (a password gallery's cookie) →
 *   nothing.
 *
 * With sizes allowed: `needPin` when the gallery has a PIN and the visitor's `mk_` cookie is not valid;
 * `needIdentity` when the caller says the visitor row lacks what `settings.identify` asks (p07 D7.23,
 * computed by the caller: this module cannot import the email parser). Without sizes both are false.
 */
export type DownloadSize = 'web' | 'full';
export type RightsMode = 'off' | 'web' | 'full' | 'after';

export type RightsGallery = {
  status: 'draft' | 'published';
  deleted: boolean;
  purpose: 'selection' | 'sharing';
  /** The mode in force (`downloadMode(settings, purpose)`: null resolved by purpose). */
  mode: RightsMode;
  hasPin: boolean;
  /** Phase 10 (expiry) sets it; until then always false. */
  expired?: boolean;
};

export type RightsContext = {
  /** The visitor may see the gallery (a password gallery: a valid `mg_` cookie). */
  accessOk: boolean;
  /** A valid `mk_` cookie for this gallery, visitor and PIN version. */
  pinOk: boolean;
  /** The visitor row has what `settings.identify` asks; undefined = not known here (the view). */
  identityOk?: boolean;
};

export type DownloadRights = { sizes: DownloadSize[]; needPin: boolean; needIdentity: boolean };

const NONE: DownloadRights = { sizes: [], needPin: false, needIdentity: false };

export function allowedSizes(mode: RightsMode, purpose: 'selection' | 'sharing'): DownloadSize[] {
  switch (mode) {
    case 'off':
      return [];
    case 'web':
      return ['web'];
    case 'full':
      return purpose === 'sharing' ? ['web', 'full'] : ['web'];
    case 'after':
      return purpose === 'sharing' ? ['web', 'full'] : [];
  }
}

export function downloadRights(gallery: RightsGallery, ctx: RightsContext): DownloadRights {
  if (gallery.status !== 'published' || gallery.deleted || gallery.expired || !ctx.accessOk) return NONE;
  const sizes = allowedSizes(gallery.mode, gallery.purpose);
  if (sizes.length === 0) return NONE;
  return { sizes, needPin: gallery.hasPin && !ctx.pinOk, needIdentity: ctx.identityOk === false };
}
