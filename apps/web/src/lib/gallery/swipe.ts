/**
 * A swipe in the lightbox (plan p06 D6.16): the step a finished pointer gesture asks for. Leftwards
 * (dx < 0) is the next photo (+1), rightwards the previous (-1); a gesture shorter than `min` px, or
 * more vertical than horizontal (a scroll, a pull), is no step (0).
 */
export const SWIPE_MIN_PX = 50;

export function swipeStep(dx: number, dy: number, min = SWIPE_MIN_PX): -1 | 0 | 1 {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return 0;
  if (Math.abs(dx) < min || Math.abs(dx) <= Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}
