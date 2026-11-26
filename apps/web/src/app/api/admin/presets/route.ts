import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';

import { noStore } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { createPreset, listAllPresets } from '@/lib/presets/presets';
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
 * A new studio preset (`{ name, settings }`; Settings → Galleries' "New preset from these defaults",
 * Phase 5's "Save as preset"). Unknown settings fields are dropped, never stored (no password, no
 * watermark image). 409 `PRESET_NAME_TAKEN` / `TOO_MANY_PRESETS`.
 */
export const POST = withErrorHandling(
  async (req: NextRequest) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const name = parsePresetName(body.name);
    if (!name.ok) return noStore(invalidParamsError(name.message, 'name'));
    const settings = parsePresetSettings(body.settings);
    if (!settings.ok) return noStore(invalidParamsError(settings.message, `settings.${settings.field}`));
    const preset = await createPreset({ name: name.value, settings: settings.value, now: new Date() });
    return noStore(NextResponse.json({ data: preset }, { status: 201 }));
  },
  { route: 'POST /api/admin/presets' },
);
