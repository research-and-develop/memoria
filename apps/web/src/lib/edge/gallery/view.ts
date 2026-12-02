import { DEFAULT_LOCALE, DEFAULT_TIME_ZONE } from '@repo/core/dates';
import { logger } from '@repo/logger';
import { accentId } from '@repo/ui/theme/gallery';
import { pairing } from '@repo/ui/theme/galleryFonts';

import type { PublicSetRow } from '../../db/queries/photo_sets/public';
import { PUBLIC_PHOTO_PAGE, type PublicPhotoRow } from '../../db/queries/photos/public';
import type { PublicCover, PublicGalleryRow } from '../../db/queries/galleries/public';
import { downloadRights, type DownloadSize } from '../../downloads/rights';
import { downloadMode, parseGallerySettings, proofingOn, type GalleryGrid, type GallerySettings, type GallerySort, type GalleryTheme } from '../../galleries/gallerySettings';
import { REV_RE } from '../../galleries/keys';
import { encodeCursor } from '../../galleries/sortKey';
import { logoFor, logoUrl, parseBrandingLogo } from '../../settings/parseLogo';
import type { SharedListPhotoRow, SharedListRow } from '../../db/queries/favorite_lists/public';
import { visitorLabel } from '../../proofing/label';
import type { VisitorState } from '../../proofing/state';
import { parseStudioInput } from '../../settings/parseStudioInput';

/**
 * The view JSON (plan p06 D6.7): what the client gallery is given, injected into the shell for the
 * first page and answered by `/g/<slug>/data` for the next ones. Built from the PUBLIC rows only, so
 * no password, client field, filename or original key can be in it; `rev` and `ext` are checked (a bad
 * row is dropped and logged) because the browser builds public URLs from them (Phase 5's `thumbKey` /
 * `displayKey`). Pure apart from that log line.
 */
export const VIEW_VERSION = 1;
/** Until Phase 4 M2's T4.11 adds them to Settings → Studio. */

type Ext = 'webp' | 'jpg';
/**
 * `[id, w, h, color, rev, ext]`: ~80 bytes a photo. `w`/`h` = the display copy's size. A 7th element,
 * the filename, only when the gallery shows filenames (plan p07 D7.8).
 */
export type ViewPhoto = [id: string, w: number, h: number, color: string, rev: string, ext: Ext, filename?: string];
export type ViewPage = { setId: string; photos: ViewPhoto[]; next: string | null };
export type ViewSet = { id: string; name: string; count: number };
export type ViewStudio = {
  name: string;
  website: string | null;
  locale: string;
  timeZone: string;
  /** The logo's public URL per background (one alone on both; null without a media domain), T4.8. */
  logo: { light: string | null; dark: string | null };
};
export type ViewCover = { id: string; w: number; h: number; color: string; rev: string; ext: Ext };
export type ViewLook = { theme: GalleryTheme; accent: string; font: string };

export type ViewGallery = ViewLook & {
  id: string;
  slug: string;
  title: string;
  date: string | null;
  purpose: 'selection' | 'sharing';
  /** Plain text: rendered as text, never HTML. */
  welcome: string;
  cover: ViewCover | null;
  grid: GalleryGrid;
  sort: GallerySort;
  /** The right-click deterrent (D6.17): selection galleries only. */
  protect: boolean;
  /** `protected`: photos come from `worker.ts`'s image route, never the media domain (D6.21–D6.23). */
  delivery: 'public' | 'protected';
};

/**
 * Proofing on this page (plan p07 D7.2, D7.23): null when it is off, or when the gallery keys are
 * missing (no `mp_` can be minted or checked). `readOnly` on a draft opened by a preview link: no visitor
 * is created on a draft (D7.3).
 */
export type ViewProofing = {
  mode: 'favourites' | 'approval';
  included: number | null;
  notes: boolean;
  retouch: boolean;
  filenames: boolean;
  identify: 'none' | 'name' | 'email' | 'either';
  readOnly: boolean;
  /** The identify dialog's Turnstile (D7.3). */
  turnstileSiteKey: string;
};

/**
 * What a visitor may download (plan p09 D9.10): the sizes `downloadRights` allows, whether a PIN is
 * still to be asked (true unless THIS visitor's `mk_` is valid: the view is never cached), and what identify asks (D7.23; here as well as in
 * `proofing`, which is null on a gallery without hearts). Null when nothing can be downloaded. Never
 * the PIN.
 */
export type ViewDownloads = {
  sizes: DownloadSize[];
  pin: boolean;
  identify: 'none' | 'name' | 'email' | 'either';
  turnstileSiteKey: string;
};

/**
 * A shared list's read-only page (plan p07 D7.17, `?list=<token>`): its name, whose it is (the label
 * rules: name, else email, else *Guest N*) and its photos in the gallery's order (filenames only when the
 * gallery shows them). Never cached.
 */
export type ViewSharedList = { name: string; sharedBy: string; photos: ViewPhoto[] };

export type GalleryPageView = {
  v: typeof VIEW_VERSION;
  kind: 'gallery';
  gallery: ViewGallery;
  studio: ViewStudio;
  media: string | null;
  sets: ViewSet[];
  page: ViewPage | null;
  proofing: ViewProofing | null;
  downloads: ViewDownloads | null;
  /** This visitor's state (D7.8), or null (no valid `mp_` for this gallery). Never in the cache. */
  me: VisitorState | null;
  /** `?list=<token>` (D7.17): the page is that list, read-only; null on the gallery itself. */
  sharedList?: ViewSharedList | null;
};

/** A password gallery without a valid access cookie: the title and look only (no photo, no cover). */
export type GalleryGateView = {
  v: typeof VIEW_VERSION;
  kind: 'gate';
  gallery: ViewLook & { slug: string; title: string };
  studio: ViewStudio;
  turnstileSiteKey: string;
};

export type GalleryView = GalleryPageView | GalleryGateView;

const isExt = (v: unknown): v is Ext => v === 'webp' || v === 'jpg';
const validMedia = (rev: string, ext: unknown): ext is Ext => REV_RE.test(rev) && isExt(ext);

/**
 * The studio row's name, website, locale and time zone (Phase 2b's parser; T4.11), else the env's
 * `APP_NAME`, no website, en-GB and UTC. Read fresh on every view, never from the photo cache.
 */
export function viewStudio(value: unknown, appName: string, extra: { branding?: unknown; mediaBaseUrl?: string | null } = {}): ViewStudio {
  const parsed = value === null || value === undefined ? null : parseStudioInput(value, { isDevelopment: false, stored: true });
  const branding = extra.branding && typeof extra.branding === 'object' ? (extra.branding as Record<string, unknown>) : {};
  const stored = parseBrandingLogo(branding.logo, { stored: true });
  const logo = stored.ok ? stored.value : null;
  const base = extra.mediaBaseUrl ?? null;
  return {
    name: parsed?.ok ? parsed.value.name : appName,
    website: parsed?.ok && parsed.value.siteUrl?.startsWith('https://') ? parsed.value.siteUrl : null,
    locale: parsed?.ok ? parsed.value.locale : DEFAULT_LOCALE,
    timeZone: parsed?.ok ? parsed.value.timeZone : DEFAULT_TIME_ZONE,
    logo: { light: logo ? logoUrl(base, logoFor(logo, 'light')) : null, dark: logo ? logoUrl(base, logoFor(logo, 'dark')) : null },
  };
}

/** The gallery's settings with registry-checked look; invalid stored fields logged, never fatal. */
export function viewSettings(row: Pick<PublicGalleryRow, 'settings'>) {
  const { value, invalid } = parseGallerySettings(row.settings);
  if (invalid.length > 0) logger.warn({ event: 'gallery_settings_invalid', fields: invalid });
  const look: ViewLook = { theme: value.theme, accent: accentId(value.accent), font: pairing(value.font).id };
  return { settings: value, look };
}

function viewCover(cover: PublicCover | null): ViewCover | null {
  if (!cover || !validMedia(cover.rev, cover.ext)) return null;
  return { id: cover.id, w: cover.w, h: cover.h, color: cover.color, rev: cover.rev, ext: cover.ext };
}

/**
 * A page from up to `PUBLIC_PHOTO_PAGE + 1` rows (the statement reads one more): the extra row only
 * says a next page exists; the cursor is the last returned photo's `sort_key`.
 */
export function viewPage(setId: string, rows: readonly PublicPhotoRow[]): ViewPage {
  const pageRows = rows.slice(0, PUBLIC_PHOTO_PAGE);
  const photos: ViewPhoto[] = [];
  let dropped = 0;
  for (const p of pageRows) {
    if (!validMedia(p.rev, p.ext)) {
      dropped += 1;
      continue;
    }
    photos.push(typeof p.filename === 'string' ? [p.id, p.w, p.h, p.color, p.rev, p.ext, p.filename] : [p.id, p.w, p.h, p.color, p.rev, p.ext]);
  }
  if (dropped > 0) logger.warn({ event: 'gallery_photo_invalid', count: dropped });
  const last = pageRows.at(-1);
  return { setId, photos, next: rows.length > PUBLIC_PHOTO_PAGE && last ? encodeCursor(last.sort_key) : null };
}

/** Does the cached photo JSON carry filenames (D7.8)? Proofing on and `filenames` set. */
export function showsFilenames(settings: GallerySettings, purpose: PublicGalleryRow['purpose']): boolean {
  return proofingOn(settings, purpose) && settings.proofing.filenames;
}

export function viewProofing(input: {
  settings: GallerySettings;
  purpose: PublicGalleryRow['purpose'];
  status: PublicGalleryRow['status'];
  hasKeys: boolean;
  turnstileSiteKey?: string;
}): ViewProofing | null {
  const { settings } = input;
  if (!input.hasKeys || !proofingOn(settings, input.purpose)) return null;
  const p = settings.proofing;
  return { mode: p.mode, included: p.included, notes: p.notes, retouch: p.retouch, filenames: p.filenames, identify: settings.identify, readOnly: input.status !== 'published', turnstileSiteKey: input.turnstileSiteKey ?? '' };
}

export function viewDownloads(input: {
  settings: GallerySettings;
  gallery: Pick<PublicGalleryRow, 'purpose' | 'status' | 'has_download_pin'>;
  hasKeys: boolean;
  turnstileSiteKey?: string;
  /** This visitor's `mk_` is valid (the handler checks it with `me`): the view asks for no PIN. */
  pinOk?: boolean;
}): ViewDownloads | null {
  const { settings, gallery } = input;
  if (!input.hasKeys) return null;
  const rights = downloadRights(
    { status: gallery.status, deleted: false, purpose: gallery.purpose, mode: downloadMode(settings, gallery.purpose), hasPin: gallery.has_download_pin },
    { accessOk: true, pinOk: input.pinOk ?? false },
  );
  if (rights.sizes.length === 0) return null;
  return { sizes: rights.sizes, pin: rights.needPin, identify: settings.identify, turnstileSiteKey: input.turnstileSiteKey ?? '' };
}

export function viewSharedList(input: {
  list: SharedListRow;
  photos: readonly SharedListPhotoRow[];
  settings: GallerySettings;
  purpose: PublicGalleryRow['purpose'];
}): ViewSharedList {
  const named = showsFilenames(input.settings, input.purpose);
  const rows = input.photos.map((p) => ({ ...p, filename: named ? p.filename : null }));
  return {
    name: input.list.name,
    sharedBy: visitorLabel({ name: input.list.visitor_name, email: input.list.visitor_email, guestNo: input.list.guest_no }),
    photos: viewPage('', rows).photos,
  };
}

export function viewSets(rows: readonly PublicSetRow[]): ViewSet[] {
  return rows.map((s) => ({ id: s.id, name: s.name, count: s.photo_count }));
}

export function galleryPageView(input: {
  gallery: PublicGalleryRow;
  studio: ViewStudio;
  mediaBaseUrl: string | null;
  sets: ViewSet[];
  page: ViewPage | null;
  hasKeys?: boolean;
  turnstileSiteKey?: string;
  me?: VisitorState | null;
  downloadPinOk?: boolean;
  sharedList?: ViewSharedList | null;
}): GalleryPageView {
  const { gallery: g } = input;
  const { settings, look } = viewSettings(g);
  return {
    v: VIEW_VERSION,
    kind: 'gallery',
    gallery: {
      id: g.id,
      slug: g.slug,
      title: g.title,
      date: g.shoot_date,
      purpose: g.purpose,
      welcome: settings.welcome,
      cover: viewCover(g.cover),
      ...look,
      grid: settings.grid,
      sort: settings.sort,
      protect: g.purpose === 'selection',
      delivery: g.delivery,
    },
    studio: input.studio,
    media: input.mediaBaseUrl,
    sets: input.sets,
    page: input.page,
    proofing: viewProofing({ settings, purpose: g.purpose, status: g.status, hasKeys: input.hasKeys ?? false, turnstileSiteKey: input.turnstileSiteKey }),
    downloads: viewDownloads({ settings, gallery: g, hasKeys: input.hasKeys ?? false, turnstileSiteKey: input.turnstileSiteKey, pinOk: input.downloadPinOk }),
    me: input.me ?? null,
    ...(input.sharedList ? { sharedList: input.sharedList } : {}),
  };
}

export function galleryGateView(input: { gallery: PublicGalleryRow; studio: ViewStudio; turnstileSiteKey: string }): GalleryGateView {
  const { look } = viewSettings(input.gallery);
  return {
    v: VIEW_VERSION,
    kind: 'gate',
    gallery: { slug: input.gallery.slug, title: input.gallery.title, ...look },
    studio: input.studio,
    turnstileSiteKey: input.turnstileSiteKey,
  };
}
