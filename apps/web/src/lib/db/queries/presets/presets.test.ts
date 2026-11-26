import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { batch, run } from '@repo/db/client';
import { createTestDb, type TestDb } from '@repo/db/test-utils';

import { deletePresetStatement, getPreset, insertPresetStatement, listPresets, MAX_PRESETS, updatePresetStatement } from './index';

let testDb: TestDb;
const opts = () => ({ db: testDb.db });
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = '2026-11-26T10:00:00.000Z';

beforeAll(async () => {
  testDb = await createTestDb();
});
afterEach(() => testDb.reset());
afterAll(() => testDb.dispose());

describe('presets', () => {
  it('insert, read (settings parsed), update, delete', async () => {
    await run(insertPresetStatement({ id: id(1), name: 'Weddings, Sofia', settings: { purpose: 'selection' }, now: NOW }), opts());
    expect(await getPreset(id(1), opts())).toMatchObject({ name: 'Weddings, Sofia', settings: { purpose: 'selection' } });
    await run(updatePresetStatement({ id: id(1), name: 'Sofia weddings', settings: { grid: 'square' }, now: NOW }), opts());
    expect(await listPresets(opts())).toEqual([expect.objectContaining({ id: id(1), name: 'Sofia weddings', settings: { grid: 'square' } })]);
    await run(deletePresetStatement(id(1)), opts());
    expect(await getPreset(id(1), opts())).toBeNull();
  });

  it('a name is unique whatever its case (uq_presets_name)', async () => {
    await run(insertPresetStatement({ id: id(1), name: 'Studio', settings: {}, now: NOW }), opts());
    await expect(run(insertPresetStatement({ id: id(2), name: 'STUDIO', settings: {}, now: NOW }), opts())).rejects.toThrow(/UNIQUE/);
  });

  it.each([
    ['an empty name', { name: '', settings: {} }],
    ['a 61-character name', { name: 'x'.repeat(61), settings: {} }],
    ['settings that are not an object', { name: 'A', settings: [1, 2] }],
  ])('%s is refused by the schema', async (_label, input) => {
    await expect(run(insertPresetStatement({ id: id(1), now: NOW, ...input }), opts())).rejects.toThrow(/CHECK/);
  });

  it('at most 100: the 101st insert changes nothing', async () => {
    await batch(
      Array.from({ length: MAX_PRESETS }, (_, i) => insertPresetStatement({ id: id(i + 1), name: `P${i}`, settings: {}, now: NOW })),
      opts(),
    );
    const res = await run(insertPresetStatement({ id: id(999), name: 'One more', settings: {}, now: NOW }), opts());
    expect(res.changes).toBe(0);
  });
});
