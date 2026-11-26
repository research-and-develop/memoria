import { NextResponse, type NextRequest } from 'next/server';

import { invalidParamsError, notFoundError } from '@repo/api/responses';
import { withErrorHandling } from '@repo/api/withErrorHandling';
import { isUuid } from '@repo/core/validation';

import { noStore, signInError } from '@/lib/auth/codeStep';
import { requireAdmin } from '@/lib/auth/requireAdmin';
import { deletePreset, updatePreset } from '@/lib/presets/presets';
import { isBuiltinPresetId, parsePresetName, parsePresetSettings } from '@/lib/settings/presets';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/** A preset id: a built-in's (`builtin:wedding`) or a studio preset's UUID; anything else is a 404 before SQL. */
const isPresetId = (id: string) => isBuiltinPresetId(id) || isUuid(id);

/**
 * Rename a studio preset and/or replace its choices (`{ name?, settings? }`). A built-in is never
 * changed: the studio's copy is created ("<name> (custom)" unless named) and answered with 201.
 */
export const PATCH = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isPresetId(id)) return notFoundError();
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    let name: string | undefined;
    if (body.name !== undefined) {
      const parsed = parsePresetName(body.name);
      if (!parsed.ok) return noStore(invalidParamsError(parsed.message, 'name'));
      name = parsed.value;
    }
    let settings;
    if (body.settings !== undefined) {
      const parsed = parsePresetSettings(body.settings);
      if (!parsed.ok) return noStore(invalidParamsError(parsed.message, `settings.${parsed.field}`));
      settings = parsed.value;
    }
    const result = await updatePreset(id, { ...(name ? { name } : {}), ...(settings ? { settings } : {}), now: new Date() });
    if (!result) return notFoundError();
    return noStore(NextResponse.json({ data: result.preset }, { status: result.copied ? 201 : 200 }));
  },
  { route: 'PATCH /api/admin/presets/[id]' },
);

/** Delete a studio preset; a built-in cannot be deleted (409). Galleries made from it keep their settings. */
export const DELETE = withErrorHandling(
  async (req: NextRequest, { params }: Params) => {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const { id } = await params;
    if (!isPresetId(id)) return notFoundError();
    const result = await deletePreset(id);
    if (result === 'builtin') return signInError(409, 'PRESET_BUILTIN', 'A built-in preset cannot be deleted.');
    if (result === 'missing') return notFoundError();
    return noStore(NextResponse.json({ data: { id } }));
  },
  { route: 'DELETE /api/admin/presets/[id]' },
);
