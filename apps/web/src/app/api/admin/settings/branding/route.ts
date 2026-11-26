import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { logger } from '@repo/logger';

import { noStore, signInError } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { readBranding, saveBranding } from '@/lib/settings/branding';
import { changedFields } from '@/lib/settings/changedFields';
import { checkLogoUpload, newLogoSlots } from '@/lib/settings/logo';
import { parseBrandingInput } from '@/lib/settings/parseBrandingInput';
import { canUseImageWatermark } from '@/lib/settings/watermark';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Settings → Branding (plan p04 T4.4): the look new galleries start from, and the studio's logo
 * (T4.8). No code (it cannot redirect links or lock anyone out, D4.12); a gallery that exists keeps
 * its own look (D4.3) but shows the current logo (D4.17). A new logo image must have been uploaded
 * through `POST …/branding/logo/upload` and is checked with `head()`. Audited with the field names only.
 */
export const PATCH = withErrorHandling(
  async (req: NextRequest) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const parsed = parseBrandingInput(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));

    const before = await readBranding();
    const added = newLogoSlots(before.logo, parsed.value.logo);
    if (added.length > 0) {
      if (!canUseImageWatermark()) return signInError(409, 'MEDIA_DOMAIN_REQUIRED', 'A logo needs the public media domain. Set it up first (see the deployment guide).');
      for (const slot of added) {
        const check = await checkLogoUpload(parsed.value.logo[slot]!);
        if (check === 'missing') return signInError(400, 'UPLOAD_MISSING', 'The logo did not finish uploading. Choose it again.', { field: 'logo' });
        if (check === 'invalid') return signInError(400, 'UPLOAD_INVALID', 'The uploaded logo is not a PNG or WebP of at most 1 MB.', { field: 'logo' });
      }
    }

    const fields = changedFields(before, parsed.value);
    if (fields.length > 0) {
      await saveBranding(parsed.value, fields);
      logger.info({ event: 'branding_settings_changed', fields, session: admin.ctx.sessionId.slice(0, 12) });
    }
    return noStore(NextResponse.json({ data: parsed.value }));
  },
  { route: 'PATCH /api/admin/settings/branding' },
);
