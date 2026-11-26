import { describe, expect, it } from 'vitest';

import { clickSelection } from './selection';

const order = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, selectable: id !== 'c' }));
const run = (selected: string[], anchor: string | null, id: string, shift: boolean) =>
  [...clickSelection({ order, selected: new Set(selected), anchor, id, shift })].sort();

describe('clickSelection', () => {
  it.each([
    ['a click selects one', [], null, 'b', false, ['b']],
    ['a click clears one', ['b', 'd'], 'b', 'b', false, ['d']],
    ['Shift without an anchor is a plain click', [], null, 'd', true, ['d']],
    ['Shift-click selects from the anchor down, skipping an unfinished photo', ['a'], 'a', 'e', true, ['a', 'b', 'd', 'e']],
    ['Shift-click upwards works the same', ['e'], 'e', 'b', true, ['b', 'd', 'e']],
    ['Shift-click on a selected photo clears the range', ['a', 'b', 'd', 'e'], 'a', 'd', true, ['e']],
    ['the range keeps selections outside it', ['e'], 'a', 'b', true, ['a', 'b', 'e']],
    ['an anchor no longer loaded: a plain click', ['a'], 'gone', 'd', true, ['a', 'd']],
  ])('%s', (_label, selected, anchor, id, shift, expected) => {
    expect(run(selected, anchor, id, shift)).toEqual(expected);
  });
});
