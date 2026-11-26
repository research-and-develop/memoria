import 'server-only';

import { AppError } from '@repo/core/error';
import { batch, type Options } from '@repo/db/client';
import { logger } from '@repo/logger';

import { conditionalAuditStatement } from '@/lib/db/queries/audit_log';
import { getGallery, type GalleryRow } from '@/lib/db/queries/galleries';
import { deletePresetStatement, getPreset, insertPresetStatement, listPresets, MAX_PRESETS, updatePresetStatement, type PresetRow } from '@/lib/db/queries/presets';
import { gallerySettingsOf } from '@/lib/galleries/galleries';
import { BUILTIN_PRESETS, builtinPreset, customCopyName, EMPTY_PRESET, parsePresetSettings, type PresetSettings } from '@/lib/settings/presets';

/**
 * Gallery presets (plan p04 T4.9, D4.19): the built-ins (code) and the studio's own (`presets`),
 * merged for the list, built-ins first. A built-in is never written: editing it creates the studio's
 * copy ("<name> (custom)" unless renamed). Every write carries its audit row (the preset's id and the
 * changed field names; never a name or a choice).
 */
export type Preset = { id: string; name: string; builtin: boolean; settings: PresetSettings };

const toPreset = (row: PresetRow): Preset => {
  const parsed = parsePresetSettings(row.settings, { stored: true });
  return { id: row.id, name: row.name, builtin: false, settings: parsed.ok ? parsed.value : { ...EMPTY_PRESET } };
};

const nameTaken = () => new AppError('Name taken', 'PRESET_NAME_TAKEN', { status: 409, field: 'name', message: 'Another preset has this name. Choose another.' });
const isNameClash = (error: unknown) => error instanceof Error && /UNIQUE constraint failed: presets\.name/.test(error.message);

/** Every preset: the built-ins, then the studio's in creation order. */
export async function listAllPresets(opts?: Options): Promise<Preset[]> {
  return [...BUILTIN_PRESETS.map((p) => ({ ...p })), ...(await listPresets(opts)).map(toPreset)];
}

export async function findPreset(id: string, opts?: Options): Promise<Preset | null> {
  const builtin = builtinPreset(id);
  if (builtin) return { ...builtin };
  const row = await getPreset(id, opts);
  return row ? toPreset(row) : null;
}

async function insert(input: { name: string; settings: PresetSettings; now: Date; summary: string }, opts?: Options): Promise<Preset> {
  const id = crypto.randomUUID();
  const now = input.now.toISOString();
  let changes: number;
  try {
    const [inserted] = await batch(
      [
        insertPresetStatement({ id, name: input.name, settings: input.settings, now }),
        conditionalAuditStatement({ action: 'create', entity: 'presets', entityId: id, summary: input.summary, details: {} }, 'changes() > 0', []),
      ],
      opts,
    );
    changes = inserted?.changes ?? 0;
  } catch (error) {
    if (isNameClash(error)) throw nameTaken();
    throw error;
  }
  if (changes === 0) throw new AppError('Too many presets', 'TOO_MANY_PRESETS', { status: 409, message: `A studio keeps at most ${MAX_PRESETS} presets. Delete one first.` });
  logger.info({ event: 'preset_created', presetId: id });
  return { id, name: input.name, builtin: false, settings: input.settings };
}

/**
 * A gallery's choices as a preset (plan p05 T5.10, "Save as preset"): purpose, access mode, sizes,
 * whether it is watermarked, the look, order and welcome note. Never its password, its watermark image
 * or its identity (D4.19).
 */
export function presetFromGallery(row: GalleryRow): PresetSettings {
  const settings = gallerySettingsOf(row);
  return {
    purpose: row.purpose,
    access: row.access,
    display: settings.processing.display,
    thumb: settings.processing.thumb,
    watermark: settings.processing.watermark !== null,
    theme: settings.theme,
    accent: settings.accent,
    font: settings.font,
    grid: settings.grid,
    sort: settings.sort,
    welcome: settings.welcome || null,
  };
}

/** The choices of a gallery that exists (not deleted), or null. */
export async function galleryPresetSettings(galleryId: string, opts?: Options): Promise<PresetSettings | null> {
  const row = await getGallery(galleryId, opts);
  return row && !row.deleted_at ? presetFromGallery(row) : null;
}

/** A new studio preset. */
export function createPreset(input: { name: string; settings: PresetSettings; now: Date }, opts?: Options): Promise<Preset> {
  return insert({ ...input, summary: 'Created a gallery preset' }, opts);
}

/**
 * Change a preset's name and/or choices. A built-in: the studio's copy is created instead (named
 * "<name> (custom)" unless a name is given) and returned; the built-in stays as shipped.
 */
export async function updatePreset(
  id: string,
  change: { name?: string; settings?: PresetSettings; now: Date },
  opts?: Options,
): Promise<{ preset: Preset; copied: boolean } | null> {
  const current = await findPreset(id, opts);
  if (!current) return null;
  const name = change.name ?? (current.builtin ? customCopyName(current.name) : current.name);
  const settings = change.settings ?? current.settings;
  if (current.builtin) {
    const preset = await insert({ name, settings, now: change.now, summary: 'Saved a built-in preset as the studio’s own' }, opts);
    return { preset, copied: true };
  }
  const fields = [...(name !== current.name ? ['name'] : []), ...(JSON.stringify(settings) !== JSON.stringify(current.settings) ? ['settings'] : [])];
  if (fields.length === 0) return { preset: current, copied: false };
  try {
    await batch(
      [
        updatePresetStatement({ id, name, settings, now: change.now.toISOString() }),
        conditionalAuditStatement({ action: 'update', entity: 'presets', entityId: id, summary: 'Changed a gallery preset', details: { fields } }, 'changes() > 0', []),
      ],
      opts,
    );
  } catch (error) {
    if (isNameClash(error)) throw nameTaken();
    throw error;
  }
  return { preset: { ...current, name, settings }, copied: false };
}

/** Delete a studio preset: `builtin` for a built-in (never deleted), `missing`, or `deleted`. */
export async function deletePreset(id: string, opts?: Options): Promise<'deleted' | 'missing' | 'builtin'> {
  if (builtinPreset(id)) return 'builtin';
  const [deleted] = await batch(
    [deletePresetStatement(id), conditionalAuditStatement({ action: 'delete', entity: 'presets', entityId: id, summary: 'Deleted a gallery preset', details: {} }, 'changes() > 0', [])],
    opts,
  );
  return (deleted?.changes ?? 0) > 0 ? 'deleted' : 'missing';
}
