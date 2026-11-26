import 'server-only';

import type { Options } from '@repo/db/client';
import { getPlatform } from '@repo/platform/current';

import { readBranding } from '@/lib/settings/branding';
import { readEmailTexts } from '@/lib/settings/emailTexts';
import { readMailSettings } from '@/lib/settings/mail';
import type { EmailTexts } from '@/lib/settings/parseEmailTexts';
import { readStudio } from '@/lib/settings/studio';

import { emailContext } from './context';
import { emailLogo } from './logo';
import type { EmailContext } from './types';

/**
 * The context an email renders with now: the studio settings (name, website, dates), the logo, who
 * signs (the mail settings' From name, else the studio name) and the photographer's email texts.
 * The relay's email job and the sharing panel's preview both use it, so the preview is what is sent.
 * React-free (the relay reaches it). `draft` (Settings → Emails' preview only): unsaved texts, and an
 * address for links while no website address is set (a preview must render; sending never does this).
 */
export async function readEmailContext(opts?: Options, draft: { texts?: EmailTexts; siteUrl?: string } = {}): Promise<EmailContext> {
  const [studio, branding, texts, mail] = await Promise.all([readStudio(opts), readBranding(opts), readEmailTexts(opts), readMailSettings(opts)]);
  return emailContext(draft.siteUrl && !studio.siteUrl ? { ...studio, siteUrl: draft.siteUrl } : studio, {
    logo: emailLogo(branding.logo, getPlatform().config()),
    senderName: mail?.from.name ?? null,
    texts: draft.texts ?? texts,
  });
}
