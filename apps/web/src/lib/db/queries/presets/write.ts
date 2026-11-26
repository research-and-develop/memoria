import { statement, type Statement } from '@repo/db/client';

import { MAX_PRESETS } from './types';

/**
 * The writes of `presets` (plan p04 T4.9): pure builders for the callers' batches. The 100-preset cap
 * is in the insert's WHERE (0 changes = `TOO_MANY_PRESETS`); a taken name fails `uq_presets_name`.
 */
export function insertPresetStatement(input: { id: string; name: string; settings: unknown; now: string }): Statement {
  return statement(
    `INSERT INTO presets (id, name, settings, created_at, updated_at)
  SELECT ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM presets) < ${MAX_PRESETS}`,
    [input.id, input.name, JSON.stringify(input.settings), input.now, input.now],
  );
}

/** Rename and/or replace the choices; 0 changes = no such preset. */
export function updatePresetStatement(input: { id: string; name: string; settings: unknown; now: string }): Statement {
  return statement('UPDATE presets SET name = ?, settings = ?, updated_at = ? WHERE id = ?', [input.name, JSON.stringify(input.settings), input.now, input.id]);
}

export function deletePresetStatement(id: string): Statement {
  return statement('DELETE FROM presets WHERE id = ?', [id]);
}
