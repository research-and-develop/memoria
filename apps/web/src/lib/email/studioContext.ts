import 'server-only';

import type { Options } from '@repo/db/client';
import { getPlatform } from '@repo/platform/current';

import { readBranding } from '@/lib/settings/branding';
import { readStudio } from '@/lib/settings/studio';

import { emailContext } from './context';
import { emailLogo } from './logo';
import type { EmailContext } from './types';

/**
 * The context an email renders with now: the studio settings (name, website, dates) and the logo.
 * The relay's email job and the sharing panel's preview both use it, so the preview is what is sent.
 * React-free (the relay reaches it).
 */
export async function readEmailContext(opts?: Options): Promise<EmailContext> {
  const [studio, branding] = await Promise.all([readStudio(opts), readBranding(opts)]);
  return emailContext(studio, { logo: emailLogo(branding.logo, getPlatform().config()) });
}
