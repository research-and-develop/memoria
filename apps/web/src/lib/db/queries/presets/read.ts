import { allRows, firstRow, statement, type Options } from '@repo/db/client';

import { MAX_PRESETS, PRESET_COLUMNS, toPresetRow, type PresetDbRow, type PresetRow } from './types';

/** The studio's presets in creation order (bounded: at most 100 exist). */
export function listPresets(opts?: Options): Promise<PresetRow[]> {
  return allRows<PresetDbRow, PresetRow>(statement(`SELECT ${PRESET_COLUMNS} FROM presets ORDER BY created_at, id LIMIT ?`, [MAX_PRESETS]), toPresetRow, opts);
}

export function getPreset(id: string, opts?: Options): Promise<PresetRow | null> {
  return firstRow<PresetDbRow, PresetRow>(statement(`SELECT ${PRESET_COLUMNS} FROM presets WHERE id = ?`, [id]), toPresetRow, opts);
}
