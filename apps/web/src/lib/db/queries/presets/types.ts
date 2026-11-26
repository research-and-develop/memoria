/** At most this many studio presets exist (the insert refuses the 101st): the list is read whole. */
export const MAX_PRESETS = 100;

/**
 * Mirrors `presets` (plan p04 T4.9): the studio's own presets only (the built-ins live in code,
 * `lib/settings/presets.ts`). `settings` is parsed from its JSON column; the app parses its fields.
 */
export type PresetRow = {
  id: string;
  name: string;
  settings: unknown;
  created_at: string;
  updated_at: string;
};

/** The raw D1 row: `settings` arrives as text. Parse in this module, never in a caller. */
export type PresetDbRow = Omit<PresetRow, 'settings'> & { settings: string };

export const PRESET_COLUMNS = 'id, name, settings, created_at, updated_at';

export function toPresetRow(row: PresetDbRow): PresetRow {
  return { ...row, settings: JSON.parse(row.settings) as unknown };
}
