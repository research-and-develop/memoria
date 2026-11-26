import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { createPreset, galleryPresetSettings, listAllPresets } from '@/lib/presets/presets';
import { parsePresetName, parsePresetSettings } from '@/lib/settings/presets';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Gallery presets (plan p04 T4.9, D4.19): the built-ins, then the studio's own. */
export const GET = withErrorHandling(
  async (req: NextRequest) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    return noStore(NextResponse.json({ data: await listAllPresets() }));
  },
  { route: 'GET /api/admin/presets' },
);

/**
 * A new studio preset: `{ name, settings }` (Settings → Galleries' "Save as preset") or
 * `{ name, galleryId }` (the gallery manager's "Save as preset", plan p05 T5.10: the choices are read
 * from the stored gallery here, never sent by the browser). Unknown settings fields are dropped, never
 * stored (no password, no watermark image). 409 `PRESET_NAME_TAKEN` / `TOO_MANY_PRESETS`.
 */
export const POST = withErrorHandling(
  async (req: NextRequest) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const name = parsePresetName(body.name);
    if (!name.ok) return noStore(invalidParamsError(name.message, 'name'));
    let settings;
    if (body.galleryId !== undefined) {
      if (!isUuid(body.galleryId)) return notFoundError();
      settings = await galleryPresetSettings(body.galleryId);
      if (!settings) return notFoundError();
    } else {
      const parsed = parsePresetSettings(body.settings);
      if (!parsed.ok) return noStore(invalidParamsError(parsed.message, `settings.${parsed.field}`));
      settings = parsed.value;
    }
    const preset = await createPreset({ name: name.value, settings, now: new Date() });
    return noStore(NextResponse.json({ data: preset }, { status: 201 }));
  },
  { route: 'POST /api/admin/presets' },
);
