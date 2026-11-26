import { describe, expect, it } from 'vitest';

import { dropAt, keyboardMoves } from './dropTarget';

const order = ['a', 'b', 'c', 'd', 'e'];
const set = (...ids: string[]) => new Set(ids);

describe('dropAt', () => {
  it.each([
    ['one photo to the start', ['d'], 0, false, { ids: ['d'], after: null, before: 'a' }],
    ['one photo between b and c', ['e'], 2, false, { ids: ['e'], after: 'b', before: 'c' }],
    ['to the end of a fully loaded set', ['a'], 5, false, { ids: ['a'], after: 'e', before: null }],
    ['a scattered selection gathers as a block, in its order', ['a', 'd'], 3, false, { ids: ['a', 'd'], after: 'c', before: 'e' }],
    ['dropped inside its own block: the block closes around it', ['b', 'd'], 3, false, { ids: ['b', 'd'], after: 'c', before: 'e' }],
    ['where it already is → nothing', ['c'], 2, false, null],
    ['just after itself → nothing', ['c'], 3, false, null],
    ['a contiguous block where it is → nothing', ['b', 'c'], 1, false, null],
    ['past the last loaded photo with more pages → refused', ['a'], 5, true, null],
    ['nothing moving → nothing', [], 2, false, null],
  ])('%s', (_label, moving, gap, more, expected) => {
    expect(dropAt(order, set(...moving), gap, more)).toEqual(expected);
  });
});

describe('keyboardMoves', () => {
  it.each([
    ['c: one earlier, one later, start, end', ['c'], false, {
      earlier: { ids: ['c'], after: 'a', before: 'b' },
      later: { ids: ['c'], after: 'd', before: 'e' },
      start: { ids: ['c'], after: null, before: 'a' },
      end: { ids: ['c'], after: 'e', before: null },
    }],
    ['a: already first', ['a'], false, {
      earlier: null,
      later: { ids: ['a'], after: 'b', before: 'c' },
      start: null,
      end: { ids: ['a'], after: 'e', before: null },
    }],
    ['b and d move as a block', ['b', 'd'], false, {
      earlier: { ids: ['b', 'd'], after: null, before: 'a' },
      later: { ids: ['b', 'd'], after: 'e', before: null },
      start: { ids: ['b', 'd'], after: null, before: 'a' },
      end: { ids: ['b', 'd'], after: 'e', before: null },
    }],
    ['e with more pages: later is not on screen; the server finds the end', ['e'], true, {
      earlier: { ids: ['e'], after: 'c', before: 'd' },
      later: null,
      start: { ids: ['e'], after: null, before: 'a' },
      end: { ids: ['e'], after: null, before: null, toEnd: true },
    }],
    ['nothing selected', [], false, { earlier: null, later: null, start: null, end: null }],
  ])('%s', (_label, selected, more, expected) => {
    expect(keyboardMoves(order, set(...selected), more)).toEqual(expected);
  });
});
