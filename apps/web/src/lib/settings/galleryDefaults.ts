import 'server-only';

import { batch, type Options } from '@repo/db/client';

import { auditStatement } from '@/lib/db/queries/audit_log';
import { upsertSiteSettingStatement } from '@/lib/db/queries/site_settings';

import { GALLERY_DEFAULTS, parseGalleryDefaultsInput, type GalleryDefaults } from './parseGalleryDefaultsInput';
import { readSettingRow } from './readSettingRow';
import { readWatermark } from './watermark';

export type { GalleryDefaults } from './parseGalleryDefaultsInput';

/** The `site_settings` key of the new-gallery defaults (plan p04 D4.2). */
export const GALLERY_DEFAULTS_SETTING_KEY = 'gallery_defaults';

/**
 * The defaults of a new gallery: the `gallery_defaults` row, else the built-in defaults, with
 * `watermarkSelection` read as false while the watermark is `none` (there is nothing to bake).
 * Never throws. Written by Settings → Galleries (M2, `saveGalleryDefaults`). React-free; server
 * components use `getGalleryDefaults()`.
 */
export async function readGalleryDefaults(opts?: Options): Promise<GalleryDefaults> {
  const [defaults, watermark] = await Promise.all([
    readStoredGalleryDefaults(opts),
    readWatermark(opts),
  ]);
  return watermark.kind === 'none' ? { ...defaults, watermarkSelection: false } : defaults;
}

/**
 * The stored row as saved (no `watermarkSelection` override), for comparing a save against: the
 * reader's override is a reading rule, not the photographer's choice.
 */
export function readStoredGalleryDefaults(opts?: Options): Promise<GalleryDefaults> {
  return readSettingRow(GALLERY_DEFAULTS_SETTING_KEY, parseGalleryDefaultsInput, () => structuredClone(GALLERY_DEFAULTS), opts);
}

/** Save the new-gallery defaults and their audit row (the changed field names only, D4.12) in one batch. */
export async function saveGalleryDefaults(value: GalleryDefaults, fields: readonly string[], opts?: Options): Promise<void> {
  await batch(
    [
      upsertSiteSettingStatement(GALLERY_DEFAULTS_SETTING_KEY, value),
      auditStatement({ action: 'update', entity: 'site_settings', entityId: GALLERY_DEFAULTS_SETTING_KEY, summary: 'Changed the gallery defaults', details: { fields } }),
    ],
    opts,
  );
}
