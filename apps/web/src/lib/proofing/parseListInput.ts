/**
 * A named list's name (plan p07 D7.17): `{ name }`, NFC, control/format/bidi characters removed, spaces
 * collapsed and trimmed, 1–40 characters (counted as SQLite's `length()`: code points). Pure.
 */
export const LIST_NAME_MAX = 40;

const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;

export type ListNameParse = { ok: true; value: string } | { ok: false; field: 'name'; message: string };

export function parseListName(body: unknown): ListNameParse {
  const raw = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).name : undefined;
  if (typeof raw !== 'string') return { ok: false, field: 'name', message: 'Name the list.' };
  const name = raw.normalize('NFC').replace(INVISIBLE, '').replace(/\s+/gu, ' ').trim();
  if (name === '') return { ok: false, field: 'name', message: 'Name the list.' };
  if ([...name].length > LIST_NAME_MAX) return { ok: false, field: 'name', message: `Keep the name to ${LIST_NAME_MAX} characters.` };
  return { ok: true, value: name };
}
