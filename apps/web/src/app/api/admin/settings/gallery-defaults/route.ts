import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { logger } from '@repo/logger';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { changedFields } from '@/lib/settings/changedFields';
import { readStoredGalleryDefaults, saveGalleryDefaults } from '@/lib/settings/galleryDefaults';
import { parseGalleryDefaultsInput } from '@/lib/settings/parseGalleryDefaultsInput';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Settings → Galleries (plan p04 T4.4): purpose, generated sizes, watermarking, access and image
 * delivery for new galleries (`protected` is refused until it exists, D4.13). No code (D4.12); a
 * gallery that exists keeps its own settings (D4.3). Audited with the field names only.
 */
export const PATCH = withErrorHandling(
  async (req: NextRequest) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const parsed = parseGalleryDefaultsInput(await req.json().catch(() => ({})));
    if (!parsed.ok) return noStore(invalidParamsError(parsed.message, parsed.field));

    const fields = changedFields(await readStoredGalleryDefaults(), parsed.value);
    if (fields.length > 0) {
      await saveGalleryDefaults(parsed.value, fields);
      logger.info({ event: 'gallery_defaults_changed', fields, session: admin.ctx.sessionId.slice(0, 12) });
    }
    return noStore(NextResponse.json({ data: parsed.value }));
  },
  { route: 'PATCH /api/admin/settings/gallery-defaults' },
);
