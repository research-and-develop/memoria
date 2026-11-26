import { statement } from '@repo/db/statement';
import type { Statement } from '@repo/platform/ports';

import { SITE_SETTING_COLUMNS, toSiteSettingRow, type SiteSettingDbRow, type SiteSettingRow } from './types';

/**
 * The public read of this table (plan p06 D6.6, D6.8): what `worker.ts` reads per gallery view — the
 * `studio` row (name, website, locale and time zone) and the `branding` row (the logo, plan p04 T4.8),
 * so a rename or a new logo shows at once. EDGE-SAFE: it imports only
 * `@repo/db/statement`, types and the import-free `./types`; code under `src/lib/edge/**` imports it
 * BY PATH (`…/site_settings/public`), never through the `index.ts` barrel (which reaches
 * `@repo/db/client`). Guard: `edge-graph`. The caller runs it on the `Db` port it holds and parses
 * the values (the handler: the studio's name, website and dates; the logo only from `branding`).
 * Two rows by primary key: one statement, at most two rows read.
 */
export function gallerySettingsStatement(): Statement {
  return statement(`SELECT ${SITE_SETTING_COLUMNS} FROM site_settings WHERE key IN (?, ?)`, ['studio', 'branding']);
}

export { toSiteSettingRow, type SiteSettingDbRow, type SiteSettingRow };
