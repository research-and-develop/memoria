import { describe, expect, it } from 'vitest';

import { isSplitWorthwhile, splitByGaps } from './splitByGaps';

/** `n` photos from `start` (`HH:MM` on 14 September 2026), one every `every` minutes. */
function burst(start: string, n: number, every = 2, day = '2026-09-14'): { takenAt: string }[] {
  const [h, m] = start.split(':').map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => {
    const total = h * 60 + m + i * every;
    const d = new Date(Date.UTC(2026, 8, Number(day.slice(8)), 0, total));
    return { takenAt: d.toISOString().slice(0, 19) };
  });
}

describe('splitByGaps', () => {
  it.each([
    ['nothing', [], 60, []],
    ['one burst', burst('14:00', 10), 60, [{ from: '2026-09-14T14:00:00', to: '2026-09-14T14:18:00', count: 10 }]],
    [
      'a 61-minute gap splits at 60',
      [...burst('14:00', 5), ...burst('15:09', 5)],
      60,
      [
        { from: '2026-09-14T14:00:00', to: '2026-09-14T14:08:00', count: 5 },
        { from: '2026-09-14T15:09:00', to: '2026-09-14T15:17:00', count: 5 },
      ],
    ],
    ['exactly the gap splits too', [...burst('14:00', 1), ...burst('15:00', 1)], 60, [
      { from: '2026-09-14T14:00:00', to: '2026-09-14T14:00:00', count: 1 },
      { from: '2026-09-14T15:00:00', to: '2026-09-14T15:00:00', count: 1 },
    ]],
    ['just under the gap does not', [...burst('14:00', 1), ...burst('14:59', 1)], 60, [{ from: '2026-09-14T14:00:00', to: '2026-09-14T14:59:00', count: 2 }]],
    ['a larger gap setting joins them', [...burst('14:00', 5), ...burst('15:09', 5)], 90, [{ from: '2026-09-14T14:00:00', to: '2026-09-14T15:17:00', count: 10 }]],
  ])('%s', (_label, photos, gap, groups) => {
    expect(splitByGaps(photos, gap)).toEqual(groups);
  });

  it('order of the input does not matter; across midnight works', () => {
    const late = burst('23:40', 5, 2);
    const next = burst('01:10', 5, 2, '2026-09-15');
    expect(splitByGaps([...next, ...late].reverse(), 60).map((g) => [g.from, g.count])).toEqual([
      ['2026-09-14T23:40:00', 5],
      ['2026-09-15T01:10:00', 5],
    ]);
  });

  it('photos without a capture time (or a malformed one) are left out', () => {
    expect(splitByGaps([{ takenAt: null }, { takenAt: 'not a date' }, ...burst('14:00', 2)], 60)).toEqual([{ from: '2026-09-14T14:00:00', to: '2026-09-14T14:02:00', count: 2 }]);
  });
});

describe('isSplitWorthwhile', () => {
  const g = (count: number) => ({ from: 'a', to: 'b', count });
  it.each([
    ['one group', [g(50)], false],
    ['two groups of 5', [g(5), g(5)], true],
    ['a group of 4', [g(40), g(4)], false],
    ['12 groups', Array.from({ length: 12 }, () => g(5)), true],
    ['13 groups', Array.from({ length: 13 }, () => g(5)), false],
  ])('%s → %s', (_label, groups, ok) => {
    expect(isSplitWorthwhile(groups)).toBe(ok);
  });
});
