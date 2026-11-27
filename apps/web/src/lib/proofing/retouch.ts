/**
 * The retouch kinds a visitor can ask for (plan p07 D7.15): a fixed registry in code. The column is
 * checked by shape only (`ck_retouch_requests_kind`), so a new kind is one line here and no migration;
 * a stored kind no longer listed shows as "Other". IMPORT-FREE: `worker.ts`'s proof parser checks kinds.
 */
export const RETOUCH_KINDS = [
  { id: 'remove-object', label: 'Remove object' },
  { id: 'black-white', label: 'Black & white' },
  { id: 'brighter', label: 'Brighter' },
  { id: 'crop', label: 'Crop tighter' },
  { id: 'skin', label: 'Skin softening' },
] as const;

export type RetouchKind = (typeof RETOUCH_KINDS)[number]['id'];

const IDS: ReadonlySet<string> = new Set(RETOUCH_KINDS.map((k) => k.id));

export function isRetouchKind(value: unknown): value is RetouchKind {
  return typeof value === 'string' && IDS.has(value);
}

export function retouchLabel(kind: string): string {
  return RETOUCH_KINDS.find((k) => k.id === kind)?.label ?? 'Other';
}
