import 'server-only';

import { batch, type Options } from '@repo/db/client';

import { auditStatement } from '@/lib/db/queries/audit_log';
import { upsertSiteSettingStatement } from '@/lib/db/queries/site_settings';

import { BRANDING_DEFAULTS, parseBrandingInput, type Branding } from './parseBrandingInput';
import { readSettingRow } from './readSettingRow';

export type { Branding } from './parseBrandingInput';

/** The `site_settings` key of the branding (plan p04 D4.2). */
export const BRANDING_SETTING_KEY = 'branding';

/**
 * The studio's branding: the `branding` row, else the built-in default (no env default). Never
 * throws. Written by Settings → Branding (M2, `saveBranding`). React-free; server components use
 * `getBranding()`.
 */
export function readBranding(opts?: Options): Promise<Branding> {
  return readSettingRow(BRANDING_SETTING_KEY, (value) => parseBrandingInput(value, { stored: true }), () => ({ ...BRANDING_DEFAULTS }), opts);
}

/** Save the branding and its audit row (the changed field names only, D4.12) in one batch. */
export async function saveBranding(value: Branding, fields: readonly string[], opts?: Options): Promise<void> {
  await batch(
    [
      upsertSiteSettingStatement(BRANDING_SETTING_KEY, value),
      auditStatement({ action: 'update', entity: 'site_settings', entityId: BRANDING_SETTING_KEY, summary: 'Changed the branding', details: { fields } }),
    ],
    opts,
  );
}
