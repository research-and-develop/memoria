import { isUuid } from '@repo/core/validation';

import type { BulkAction, DropInput } from './manager';
import { cleanText } from './parseGalleryInput';
import { SPLIT_MAX_GROUPS, TAKEN_AT_RE } from './splitByGaps';
import { MAX_BULK_PHOTOS } from '@/lib/db/queries/photos/types';

/** The manager's request bodies (plan p05 T5.6). Pure. */

type Parsed<T> = { ok: true; value: T } | { ok: false; field: string; message: string };
const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const uuids = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= max && v.every((id) => typeof id === 'string' && isUuid(id));

export const SET_NAME_MAX = 60;

export function parseSetName(body: unknown): Parsed<string> {
  const name = record(body).name;
  const value = typeof name === 'string' ? cleanText(name) : '';
  if (!value || [...value].length > SET_NAME_MAX) return { ok: false, field: 'name', message: `Name the set (up to ${SET_NAME_MAX} characters).` };
  return { ok: true, value };
}

export function parseSetOrder(body: unknown): Parsed<string[]> {
  const ids = record(body).ids;
  return uuids(ids, 50) && new Set(ids).size === ids.length ? { ok: true, value: ids } : { ok: false, field: 'ids', message: 'Send every set of the gallery once, in the new order.' };
}

export function parseBulk(body: unknown): Parsed<{ ids: string[]; bulk: BulkAction }> {
  const input = record(body);
  if (!uuids(input.ids, MAX_BULK_PHOTOS)) return { ok: false, field: 'ids', message: `Select 1–${MAX_BULK_PHOTOS} photos.` };
  const ids = [...new Set(input.ids)];
  switch (input.action) {
    case 'hide':
    case 'show':
    case 'delete':
      return { ok: true, value: { ids, bulk: { action: input.action } } };
    case 'move':
      if (typeof input.setId !== 'string' || !isUuid(input.setId)) return { ok: false, field: 'setId', message: 'Choose the set to move the photos to.' };
      return { ok: true, value: { ids, bulk: { action: 'move', setId: input.setId } } };
    default:
      return { ok: false, field: 'action', message: 'Choose move, hide, show or delete.' };
  }
}

export function parsePhotoId(body: unknown): Parsed<string> {
  const id = record(body).photoId;
  return typeof id === 'string' && isUuid(id) ? { ok: true, value: id } : { ok: false, field: 'photoId', message: 'Choose a photo.' };
}

/**
 * A drop (plan p05 T5.13, Open question 16b): the set, the moved photos in their new order (1–90
 * distinct UUIDs: they reach SQL inside one JSON parameter, so each is checked here), and the
 * neighbours they go between (null: the start or the end), neither of them moved; or `toEnd`.
 */
export function parseDrop(body: unknown): Parsed<DropInput> {
  const input = record(body);
  if (typeof input.setId !== 'string' || !isUuid(input.setId)) return { ok: false, field: 'setId', message: 'Choose the set.' };
  if (!uuids(input.ids, MAX_BULK_PHOTOS) || new Set(input.ids).size !== input.ids.length) {
    return { ok: false, field: 'ids', message: `Move 1–${MAX_BULK_PHOTOS} photos at a time.` };
  }
  const neighbour = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' && isUuid(v) ? v : undefined);
  const after = neighbour(input.after);
  const before = neighbour(input.before);
  const ids = input.ids;
  for (const [field, value] of [
    ['after', after],
    ['before', before],
  ] as const) {
    if (value === undefined || (value !== null && ids.includes(value))) return { ok: false, field, message: 'Drop the photos next to a photo that is not moving.' };
  }
  if (after !== null && after === before) return { ok: false, field: 'before', message: 'Drop the photos between two different photos.' };
  if (input.toEnd !== undefined && input.toEnd !== true) return { ok: false, field: 'toEnd', message: 'Send toEnd: true, or leave it out.' };
  if (input.toEnd === true) {
    if (after !== null || before !== null) return { ok: false, field: 'toEnd', message: 'Move to the end, or between two photos: not both.' };
    return { ok: true, value: { setId: input.setId, ids, after: null, before: null, toEnd: true } };
  }
  return { ok: true, value: { setId: input.setId, ids, after: after ?? null, before: before ?? null } };
}

/** An auto-split (plan p05 T5.11, Open question 14e): the source set, what it held when grouped, and the new sets. */
export type SplitInput = {
  sourceSetId: string;
  /** The source set's photos and highest `taken_key` when the client grouped them (the split's guard). */
  expect: { count: number; maxTakenKey: string };
  /** The groups after the first, which stays in the source set: a name and its first capture time. */
  groups: { name: string; from: string }[];
};

export function parseSplit(body: unknown): Parsed<SplitInput> {
  const input = record(body);
  if (typeof input.sourceSetId !== 'string' || !isUuid(input.sourceSetId)) return { ok: false, field: 'sourceSetId', message: 'Choose the set to split.' };
  const expect = record(input.expect);
  const count = expect.count;
  const maxTakenKey = expect.maxTakenKey;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 100_000) return { ok: false, field: 'expect', message: 'The set to split is missing its photo count.' };
  if (typeof maxTakenKey !== 'string' || !(maxTakenKey === '~' || TAKEN_AT_RE.test(maxTakenKey))) return { ok: false, field: 'expect', message: 'The set to split is missing its last capture time.' };
  const raw = Array.isArray(input.groups) ? input.groups : [];
  if (raw.length < 1 || raw.length > SPLIT_MAX_GROUPS - 1) return { ok: false, field: 'groups', message: `Split into 2–${SPLIT_MAX_GROUPS} sets.` };
  const groups: SplitInput['groups'] = [];
  for (const g of raw) {
    const name = cleanText(typeof record(g).name === 'string' ? (record(g).name as string) : '');
    const from = record(g).from;
    if (!name || [...name].length > SET_NAME_MAX) return { ok: false, field: 'groups', message: `Name every new set (up to ${SET_NAME_MAX} characters).` };
    if (typeof from !== 'string' || !TAKEN_AT_RE.test(from)) return { ok: false, field: 'groups', message: 'A group has no capture time.' };
    if (groups.length > 0 && from <= groups[groups.length - 1]!.from) return { ok: false, field: 'groups', message: 'The groups must be in capture-time order.' };
    groups.push({ name, from });
  }
  return { ok: true, value: { sourceSetId: input.sourceSetId, expect: { count, maxTakenKey }, groups } };
}
