import { DEFAULT_LOCALE, DEFAULT_TIME_ZONE } from '@repo/core/dates';

import { EMAIL_TEXT_DEFAULTS, type EmailTexts } from '@/lib/settings/parseEmailTexts';
import type { Studio } from '@/lib/settings/parseStudioInput';
import { JobError } from '@/lib/jobs/types';

import type { EmailContext, EmailLogo } from './types';

/** A path inside the site: `/` then no second `/`, no backslash, no whitespace or control character. */
const PATH_RE = /^\/(?![/\\])[^\s\\\p{Cc}]*$/u;

/**
 * The context every template renders with (D3.8), from the studio settings (`readStudio()`). Links
 * are only ever the website address + a path: a template cannot link elsewhere. Pure.
 */
export function emailContext(studio: Pick<Studio, 'name' | 'siteUrl'> & Partial<Pick<Studio, 'locale' | 'timeZone'>>, extra: { logo?: EmailLogo | null; senderName?: string | null; texts?: EmailTexts } = {}): EmailContext {
  return {
    studioName: studio.name,
    siteUrl: studio.siteUrl,
    zone: { locale: studio.locale ?? DEFAULT_LOCALE, timeZone: studio.timeZone ?? DEFAULT_TIME_ZONE },
    logo: extra.logo ?? null,
    senderName: extra.senderName?.trim() || studio.name,
    texts: extra.texts ?? EMAIL_TEXT_DEFAULTS,
    link(path) {
      if (!PATH_RE.test(path)) throw new Error(`emailContext.link: not a site path: ${path}`);
      // No address known: retried, so setting one in Settings → Studio recovers the queue.
      if (!studio.siteUrl) throw new JobError('SITE_URL_MISSING');
      return `${studio.siteUrl}${path}`;
    },
  };
}
