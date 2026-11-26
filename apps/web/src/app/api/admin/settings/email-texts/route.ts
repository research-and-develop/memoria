import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { logger } from '@repo/logger';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { changedEmailTextFields, readEmailTexts, saveEmailTexts } from '@/lib/settings/emailTexts';
import { parseEmailTexts } from '@/lib/settings/parseEmailTexts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Settings → Emails → Client emails (plan p04 T4.10): the photographer's subject, intro and sign-off
 * per client email. No code (words cannot redirect a link: links go only through `ctx.link`, D4.12);
 * audited with the changed field names, never the words.
 */
export const PATCH = withErrorHandling(
  async (req: NextRequest) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const parsed = parseEmailTexts(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const fields = changedEmailTextFields(await readEmailTexts(), parsed.value);
    if (fields.length > 0) {
      await saveEmailTexts(parsed.value, fields);
      logger.info({ event: 'email_texts_changed', fields, session: admin.ctx.sessionId.slice(0, 12) });
    }
    return noStore(NextResponse.json({ data: parsed.value }));
  },
  { route: 'PATCH /api/admin/settings/email-texts' },
);
