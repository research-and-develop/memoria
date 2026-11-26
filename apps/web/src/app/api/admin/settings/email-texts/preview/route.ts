import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { readEmailContext } from '@/lib/email/studioContext';
import { galleryReadyTemplate, SAMPLE_GALLERY_READY } from '@/lib/email/templates/galleryReady';
import { parseEmailTexts } from '@/lib/settings/parseEmailTexts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The preview of Settings → Emails → Client emails (plan p04 T4.10): the `gallery.ready` email with the
 * DRAFT texts and a sample gallery, rendered by the same template and context the relay uses. Nothing
 * is saved or sent. Without a website address the links use this site's address (a preview only).
 */
export const POST = withErrorHandling(
  async (req: NextRequest) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const parsed = parseEmailTexts(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));
    const ctx = await readEmailContext(undefined, { texts: parsed.value, siteUrl: new URL(req.url).origin });
    return noStore(NextResponse.json({ data: galleryReadyTemplate.render(SAMPLE_GALLERY_READY, ctx) }));
  },
  { route: 'POST /api/admin/settings/email-texts/preview' },
);
