/**
 * Auto-split by capture-time gaps (plan p05 T5.11, Open question 14). Pure: the upload panel suggests
 * a split from it, and the split route checks the client's groups against the same rules.
 *
 * A capture time is EXIF `DateTimeOriginal` as written: local, no zone (`YYYY-MM-DDTHH:MM:SS`, the
 * photo's `taken_key`). Gaps are measured between consecutive times as if they were UTC: the camera's
 * clock is one zone, so the differences are right (a daylight-saving change inside a shoot is ignored).
 * Photos without a capture time are not grouped: they stay where they were dropped.
 */
export type TimedPhoto = { takenAt: string | null };

/** One group: its first and last capture time and how many photos it holds. */
export type GapGroup = { from: string; to: string; count: number };

export const SPLIT_GAP_DEFAULT_MINUTES = 60;
export const SPLIT_GAP_MIN_MINUTES = 15;
export const SPLIT_GAP_MAX_MINUTES = 240;
/** A group smaller than this is not worth a set: no suggestion (Open question 14b). */
export const SPLIT_MIN_GROUP = 5;
/** At most this many groups per split: the batch stays far inside D1's limits (14e). */
export const SPLIT_MAX_GROUPS = 12;

export const TAKEN_AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

const minutesOf = (takenAt: string): number => Date.parse(`${takenAt}Z`) / 60_000;

/** The photos with a capture time, grouped where consecutive times are at least `minGapMinutes` apart. */
export function splitByGaps(photos: readonly TimedPhoto[], minGapMinutes: number): GapGroup[] {
  const times = photos
    .map((p) => p.takenAt)
    .filter((t): t is string => t !== null && TAKEN_AT_RE.test(t) && Number.isFinite(minutesOf(t)))
    .sort();
  const groups: GapGroup[] = [];
  for (const t of times) {
    const last = groups.at(-1);
    if (last && minutesOf(t) - minutesOf(last.to) < minGapMinutes) {
      last.to = t;
      last.count += 1;
    } else {
      groups.push({ from: t, to: t, count: 1 });
    }
  }
  return groups;
}

/** Whether a split is worth suggesting: at least two groups, each with at least 5 photos, at most 12. */
export function isSplitWorthwhile(groups: readonly GapGroup[]): boolean {
  return groups.length >= 2 && groups.length <= SPLIT_MAX_GROUPS && groups.every((g) => g.count >= SPLIT_MIN_GROUP);
}
