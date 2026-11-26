import { describe, expect, it } from 'vitest';

import { SWIPE_MIN_PX, swipeStep } from './swipe';

describe('swipeStep', () => {
  it.each([
    ['a long swipe left → next', -120, 10, 1],
    ['a long swipe right → previous', 120, -10, -1],
    ['exactly the minimum counts', -SWIPE_MIN_PX, 0, 1],
    ['just short of it is a tap', -(SWIPE_MIN_PX - 1), 0, 0],
    ['a tap', 0, 0, 0],
    ['more vertical than horizontal (a scroll)', -80, 120, 0],
    ['a diagonal exactly 45° is not a swipe', 80, 80, 0],
    ['NaN (a lost pointer) is nothing', Number.NaN, 0, 0],
  ] as const)('%s', (_label, dx, dy, step) => {
    expect(swipeStep(dx, dy)).toBe(step);
  });

  it('takes another minimum', () => {
    expect(swipeStep(-30, 0, 20)).toBe(1);
    expect(swipeStep(-30, 0, 40)).toBe(0);
  });
});
