import { describe, expect, it } from 'vitest';

import { PROOF_MAX_BYTES, PROOF_MAX_OPS, groupProofOps, parseProofOps, type ProofOp } from './proofOps';

const id = (n: number) => `0b5a29ce-2e47-4085-9e66-${n.toString(16).padStart(12, '0')}`;
const P1 = id(1);
const P2 = id(2);
const L1 = id(101);
const body = (ops: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ v: 1, ops, ...extra });

describe('parseProofOps (plan p07 D7.6)', () => {
  it.each<[string, unknown, ProofOp]>([
    ['heart on', { op: 'heart', photo: P1, on: true }, { op: 'heart', photo: P1, on: true }],
    ['heart off', { op: 'heart', photo: P1, on: false }, { op: 'heart', photo: P1, on: false }],
    ['verdict approve', { op: 'verdict', photo: P1, value: 'approve' }, { op: 'verdict', photo: P1, value: 'approve' }],
    ['verdict none', { op: 'verdict', photo: P1, value: 'none' }, { op: 'verdict', photo: P1, value: 'none' }],
    ['list', { op: 'list', list: L1, photo: P1, on: true }, { op: 'list', list: L1, photo: P1, on: true }],
    ['retouch', { op: 'retouch', photo: P1, kind: 'black-white', on: true }, { op: 'retouch', photo: P1, kind: 'black-white', on: true }],
  ])('reads %s', (_label, op, expected) => {
    expect(parseProofOps(body([op]))).toEqual({ ok: true, ops: [expected] });
  });

  it.each<[string, string]>([
    ['not JSON', '{'],
    ['not an object', '[]'],
    ['no version', JSON.stringify({ ops: [{ op: 'heart', photo: P1, on: true }] })],
    ['version 2', JSON.stringify({ v: 2, ops: [{ op: 'heart', photo: P1, on: true }] })],
    ['an extra top-level field', body([{ op: 'heart', photo: P1, on: true }], { at: 1 })],
    ['no ops', body([])],
    [`${PROOF_MAX_OPS + 1} ops`, body(Array.from({ length: PROOF_MAX_OPS + 1 }, (_, n) => ({ op: 'heart', photo: id(n), on: true })))],
    ['an unknown op', body([{ op: 'star', photo: P1, on: true }])],
    ['a toggle (no on)', body([{ op: 'heart', photo: P1 }])],
    ['on as a string', body([{ op: 'heart', photo: P1, on: 'true' }])],
    ['an extra field on an op', body([{ op: 'heart', photo: P1, on: true, list: L1 }])],
    ['an upper-case photo id', body([{ op: 'heart', photo: P1.toUpperCase(), on: true }])],
    ['a photo id that is no UUID', body([{ op: 'heart', photo: '1', on: true }])],
    ['a bad verdict', body([{ op: 'verdict', photo: P1, value: 'maybe' }])],
    ['a list op without a list', body([{ op: 'list', photo: P1, on: true }])],
    ['a retouch kind not in the registry', body([{ op: 'retouch', photo: P1, kind: 'sepia', on: true }])],
    ['four named lists', body([1, 2, 3, 4].map((n) => ({ op: 'list', list: id(100 + n), photo: P1, on: true })))],
  ])('refuses %s (nothing is written)', (_label, text) => {
    expect(parseProofOps(text)).toMatchObject({ ok: false });
  });

  it('allows three named lists', () => {
    expect(parseProofOps(body([1, 2, 3].map((n) => ({ op: 'list', list: id(100 + n), photo: P1, on: true }))))).toMatchObject({ ok: true });
  });

  it(`refuses a body over ${PROOF_MAX_BYTES} bytes, counted in bytes`, () => {
    const ops = Array.from({ length: 50 }, (_, n) => ({ op: 'heart', photo: id(n), on: true }));
    expect(body(ops).length).toBeLessThan(PROOF_MAX_BYTES);
    expect(parseProofOps(body(ops))).toMatchObject({ ok: true });
    // Padding of multi-byte characters: under the limit in characters, over it in bytes.
    const padded = `${body(ops).slice(0, -1)},"pad":"${'é'.repeat(PROOF_MAX_BYTES / 2)}"}`;
    expect(padded.length).toBeLessThan(PROOF_MAX_BYTES * 2);
    expect(parseProofOps(padded)).toEqual({ ok: false, message: 'Too many changes at once.' });
  });
});

describe('groupProofOps (D7.6, D7.7)', () => {
  it('the last op wins per (op, photo, target)', () => {
    const groups = groupProofOps([
      { op: 'heart', photo: P1, on: true },
      { op: 'heart', photo: P2, on: true },
      { op: 'heart', photo: P1, on: false },
      { op: 'retouch', photo: P1, kind: 'crop', on: true },
      { op: 'retouch', photo: P1, kind: 'skin', on: true },
      { op: 'retouch', photo: P1, kind: 'crop', on: false },
      { op: 'list', list: L1, photo: P1, on: true },
      { op: 'list', list: id(102), photo: P1, on: false },
    ]);
    expect(groups).toEqual({
      heartOn: [{ i: 1, photo: P2 }],
      heartOff: [{ i: 2, photo: P1 }],
      approve: [],
      reject: [],
      clear: [],
      listOn: [{ i: 6, photo: P1, list: L1 }],
      listOff: [{ i: 7, photo: P1, list: id(102) }],
      retouchOn: [{ i: 4, photo: P1, kind: 'skin' }],
      retouchOff: [{ i: 5, photo: P1, kind: 'crop' }],
      superseded: [0, 3],
    });
  });

  it('verdicts: approve, reject and none are separate groups; the last per photo wins', () => {
    const groups = groupProofOps([
      { op: 'verdict', photo: P1, value: 'approve' },
      { op: 'verdict', photo: P2, value: 'reject' },
      { op: 'verdict', photo: P1, value: 'none' },
      { op: 'verdict', photo: id(3), value: 'approve' },
    ]);
    expect(groups.approve).toEqual([{ i: 3, photo: id(3) }]);
    expect(groups.reject).toEqual([{ i: 1, photo: P2 }]);
    expect(groups.clear).toEqual([{ i: 2, photo: P1 }]);
    expect(groups.superseded).toEqual([0]);
  });

  it('a heart and a verdict on one photo are different targets', () => {
    const groups = groupProofOps([
      { op: 'heart', photo: P1, on: true },
      { op: 'verdict', photo: P1, value: 'approve' },
    ]);
    expect(groups.heartOn).toHaveLength(1);
    expect(groups.approve).toHaveLength(1);
    expect(groups.superseded).toEqual([]);
  });

  it('every op lands in exactly one group or in superseded', () => {
    const ops: ProofOp[] = Array.from({ length: 50 }, (_, n) => {
      const photo = id(n % 7);
      return n % 4 === 0
        ? { op: 'heart', photo, on: n % 3 === 0 }
        : n % 4 === 1
          ? { op: 'verdict', photo, value: (['approve', 'reject', 'none'] as const)[n % 3]! }
          : n % 4 === 2
            ? { op: 'list', list: id(100 + (n % 3)), photo, on: n % 2 === 0 }
            : { op: 'retouch', photo, kind: (['crop', 'skin', 'brighter'] as const)[n % 3]!, on: n % 5 !== 0 };
    });
    const { superseded, ...groups } = groupProofOps(ops);
    const seen = [...superseded, ...Object.values(groups).flatMap((g) => g.map((item) => item.i))].sort((a, b) => a - b);
    expect(seen).toEqual(ops.map((_, i) => i));
  });
});
