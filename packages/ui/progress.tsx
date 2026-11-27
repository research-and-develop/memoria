import * as React from 'react';
import { twMerge } from './cn';

/**
 * A progress bar (plan p07 D7.21): the upload panel's bytes sent, a client's favourites against the
 * number included. `role="progressbar"` with `aria-valuemin`/`max`/`now` and `aria-valuetext`; name
 * it with `aria-label` or `aria-labelledby`.
 *
 * - The fill is `accent`; past `max` it is `alert`, the bar stays full and the default value text
 *   says how many over ("53 of 50, 3 over"). `aria-valuenow` stays within 0…max (ARIA requires it);
 *   the value text carries the real number.
 * - `max` missing (or not a positive number) renders nothing: "no number included" shows only text.
 * - The width change animates, except under `prefers-reduced-motion`.
 * - The track is `line`, not `wash`: in a client gallery `wash` is the bar's own surface.
 */
export type ProgressProps = Omit<React.HTMLAttributes<HTMLDivElement>, 'role' | 'children'> & {
  value: number;
  max?: number;
  /** What a screen reader reads; default "{value} of {max}" (", {n} over" past the max). */
  valueText?: string;
};

export function progressValueText(value: number, max: number): string {
  return value > max ? `${value} of ${max}, ${value - max} over` : `${value} of ${max}`;
}

export const Progress = React.forwardRef<HTMLDivElement, ProgressProps>(function Progress({ value, max, valueText, className, ...props }, ref) {
  if (max === undefined || !Number.isFinite(max) || max <= 0) return null;
  const now = Number.isFinite(value) ? Math.max(0, value) : 0;
  const over = now > max;
  const percent = Math.min(100, (now / max) * 100);
  return (
    <div
      {...props}
      ref={ref}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(now, max)}
      aria-valuetext={valueText ?? progressValueText(now, max)}
      className={twMerge('h-2 w-full overflow-hidden rounded-full bg-line', className)}
    >
      <div
        data-over={over || undefined}
        className={twMerge('h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none', over ? 'bg-alert' : 'bg-accent')}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
});
