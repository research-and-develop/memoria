import { describe, expect, it } from 'vitest';

import { LIST_MAX } from '../../db/queries/favorites/public';
import type { ProofListRow } from '../../db/queries/favorite_lists/public';
import { PROOF_MAX_STATEMENTS, flushPlan, gateGroups } from './proof';
import { PROOF_MAX_OPS, groupProofOps, type ProofOp } from './proofOps';

const G = '9a11e700-0000-4000-8000-000000000001';
const V = '0b5a29ce-2e47-4085-9e66-d2ec04debf13';
const id = (n: number) => `0b5a29ce-2e47-4085-9e66-${n.toString(16).padStart(12, '0')}`;
const FAV = id(900);
const REJ = id(901);
const L1 = id(101);

const lists = (over: Partial<Record<'fav' | 'rej', Partial<ProofListRow>>> = {}, named: ProofListRow[] = []): ProofListRow[] => [
  { id: FAV, kind: 'favourites', locked: 0, size: 0, ...over.fav },
  { id: REJ, kind: 'rejected', locked: 0, size: 0, ...over.rej },
  ...named,
];
const photos = (...ns: number[]) => ns.map((n) => ({ id: id(n) }));
const plan = (ops: ProofOp[]) => flushPlan({ galleryId: G, visitorId: V, groups: groupProofOps(ops) });

/** Every shape of a full flush: 50 ops of each family and every mix, the worst cases for S7.1. */
const worst: [string, ProofOp[]][] = [
  ['50 hearts on', Array.from({ length: PROOF_MAX_OPS }, (_, n) => ({ op: 'heart', photo: id(n), on: true }))],
  ['50 hearts, on and off', Array.from({ length: PROOF_MAX_OPS }, (_, n) => ({ op: 'heart', photo: id(n), on: n % 2 === 0 }))],
  ['50 verdicts of all three values', Array.from({ length: PROOF_MAX_OPS }, (_, n) => ({ op: 'verdict', photo: id(n), value: (['approve', 'reject', 'none'] as const)[n % 3]! }))],
  ['50 list ops over 3 lists', Array.from({ length: PROOF_MAX_OPS }, (_, n) => ({ op: 'list', list: id(100 + (n % 3)), photo: id(n), on: n % 2 === 0 }))],
  ['50 retouch ops of every kind', Array.from({ length: PROOF_MAX_OPS }, (_, n) => ({ op: 'retouch', photo: id(n), kind: (['remove-object', 'black-white', 'brighter', 'crop', 'skin'] as const)[n % 5]!, on: n % 2 === 0 }))],
  [
    'everything at once',
    Array.from({ length: PROOF_MAX_OPS }, (_, n): ProofOp => {
      const photo = id(n);
      switch (n % 6) {
        case 0:
          return { op: 'heart', photo, on: true };
        case 1:
          return { op: 'heart', photo, on: false };
        case 2:
          return { op: 'verdict', photo, value: (['approve', 'reject', 'none'] as const)[n % 3]! };
        case 3:
          return { op: 'list', list: id(100 + (n % 3)), photo, on: n % 2 === 0 };
        default:
          return { op: 'retouch', photo, kind: 'crop', on: n % 4 === 0 };
      }
    }),
  ],
];

describe('S7.1: a 50-change flush is ≤ 12 statements of ≤ 100 parameters (plan p07 D7.7)', () => {
  it.each(worst)('%s', (_label, ops) => {
    const { statements } = plan(ops);
    expect(statements.length).toBeLessThanOrEqual(PROOF_MAX_STATEMENTS);
    for (const s of statements) expect(s.params.length).toBeLessThanOrEqual(100);
  });

  it('the layout: the photos and lists first, the counts last; empty groups write nothing', () => {
    const { statements } = plan([{ op: 'heart', photo: id(1), on: true }]);
    expect(statements).toHaveLength(4);
    expect(statements[0]!.sql).toMatch(/FROM photos/);
    expect(statements[1]!.sql).toMatch(/FROM favorite_lists/);
    expect(statements[2]!.sql).toMatch(/INSERT OR IGNORE INTO favorites/);
    expect(statements[3]!.sql).toMatch(/GROUP BY l\.kind/);
  });
});

describe('gateGroups: what the settings do not offer is refused `off`', () => {
  const ops: ProofOp[] = [
    { op: 'heart', photo: id(1), on: true },
    { op: 'verdict', photo: id(2), value: 'approve' },
    { op: 'retouch', photo: id(3), kind: 'crop', on: true },
    { op: 'list', list: L1, photo: id(4), on: true },
  ];
  it.each([
    ['favourites, retouch on', { mode: 'favourites', retouch: true }, [1]],
    ['approval, retouch on', { mode: 'approval', retouch: true }, [0]],
    ['favourites, retouch off', { mode: 'favourites', retouch: false }, [1, 2]],
  ] as const)('%s', (_label, proofing, off) => {
    const { refused } = gateGroups(groupProofOps(ops), proofing);
    expect(refused.map((r) => r.i).sort()).toEqual(off);
    expect(refused.every((r) => r.reason === 'off')).toBe(true);
  });
});

describe('decide: the refusals, from the state the writes see', () => {
  it('a hidden, deleted or foreign photo → photo; the others apply', () => {
    const { decide } = plan([
      { op: 'heart', photo: id(1), on: true },
      { op: 'heart', photo: id(2), on: true },
    ]);
    expect(decide(photos(1), lists())).toEqual([{ i: 1, reason: 'photo' }]);
  });

  it('a submitted selection → locked for hearts, verdicts and retouch; named lists still apply', () => {
    const { decide } = plan([
      { op: 'heart', photo: id(1), on: true },
      { op: 'heart', photo: id(2), on: false },
      { op: 'verdict', photo: id(3), value: 'reject' },
      { op: 'retouch', photo: id(1), kind: 'skin', on: true },
      { op: 'retouch', photo: id(1), kind: 'crop', on: false },
      { op: 'list', list: L1, photo: id(1), on: true },
    ]);
    const refused = decide(photos(1, 2, 3), lists({ fav: { locked: 1 } }, [{ id: L1, kind: 'named', locked: 0, size: 0 }]));
    expect(refused.map((r) => [r.i, r.reason]).sort()).toEqual([
      [0, 'locked'],
      [1, 'locked'],
      [2, 'locked'],
      [3, 'locked'],
      [4, 'locked'],
    ]);
  });

  it(`the ${LIST_MAX} cap → cap for the whole group that could pass it`, () => {
    const { decide } = plan([
      { op: 'heart', photo: id(1), on: true },
      { op: 'heart', photo: id(2), on: true },
    ]);
    expect(decide(photos(1, 2), lists({ fav: { size: LIST_MAX - 2 } }))).toEqual([]);
    expect(decide(photos(1, 2), lists({ fav: { size: LIST_MAX - 1 } }))).toEqual([
      { i: 0, reason: 'cap' },
      { i: 1, reason: 'cap' },
    ]);
  });

  it('a named list of another visitor (not read) → off; the cap counts per list', () => {
    const { decide } = plan([
      { op: 'list', list: L1, photo: id(1), on: true },
      { op: 'list', list: id(102), photo: id(1), on: true },
      { op: 'list', list: id(103), photo: id(1), on: false },
    ]);
    expect(decide(photos(1), lists({}, [{ id: L1, kind: 'named', locked: 0, size: LIST_MAX - 1 }, { id: id(102), kind: 'named', locked: 0, size: LIST_MAX }]))).toEqual([
      { i: 1, reason: 'cap' },
      { i: 2, reason: 'off' },
    ]);
  });

  it('no lists at all (no visitor rows) → off', () => {
    const { decide } = plan([
      { op: 'heart', photo: id(1), on: true },
      { op: 'heart', photo: id(2), on: false },
    ]);
    expect(decide(photos(1), [])).toEqual([
      { i: 0, reason: 'off' },
      { i: 1, reason: 'off' },
    ]);
  });
});
