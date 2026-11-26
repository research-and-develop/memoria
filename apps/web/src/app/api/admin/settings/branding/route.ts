import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { logger } from '@repo/logger';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { readBranding, saveBranding } from '@/lib/settings/branding';
import { changedFields } from '@/lib/settings/changedFields';
import { parseBrandingInput } from '@/lib/settings/parseBrandingInput';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Settings → Branding (plan p04 T4.4): the look new galleries start from. No code (it cannot
 * redirect links or lock anyone out, D4.12); a gallery that exists keeps its own look (D4.3).
 * Audited with the field names only.
 */
export const PATCH = withErrorHandling(
  async (req: NextRequest) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const parsed = parseBrandingInput(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));

    const fields = changedFields(await readBranding(), parsed.value);
    if (fields.length > 0) {
      await saveBranding(parsed.value, fields);
      logger.info({ event: 'branding_settings_changed', fields, session: admin.ctx.sessionId.slice(0, 12) });
    }
    return noStore(NextResponse.json({ data: parsed.value }));
  },
  { route: 'PATCH /api/admin/settings/branding' },
);
