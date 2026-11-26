/**
 * Custom order (plan p05 T5.13, Open question 16a). Pure.
 *
 * In a `custom` gallery a photo's `sort_key` is any string that sorts where the photographer put it:
 * - after a switch to Custom or a renumber: `c|<rank>|<id>`, the rank the photo's place in its set,
 *   zero-padded (the SQL in `queries/photos/order.ts` writes these; `renumberedKey` is its reference);
 * - a new upload: `d|<name_key>|<taken_key>|<id>` (composed at registration), after every `c|` key;
 * - a dropped photo: `<between>|<id>`, `<between>` a string strictly between its two new neighbours.
 *
 * Keys compare as SQLite compares TEXT (BINARY: UTF-8 bytes, i.e. code points), never as JavaScript
 * compares strings (UTF-16 units), so `compareKeys` is the order every test holds them to. The id
 * suffix keeps every key unique (a page cursor needs that).
 */

/** The longest `<between>` part; past it `keysBetween` returns null and the set is renumbered. */
export const RANK_MAX = 120;
/** The rank's width in `c|<rank>|<id>` (sets hold far fewer photos than 10^6). */
export const RANK_WIDTH = 6;
/** Where new uploads start: a drop at the end of a set stays before later uploads when it can. */
export const UPLOADS_PREFIX = 'd|';

/** The characters `<between>` is made of when it needs a new one: `0`–`z`, never `|`. */
const LO = 0x30;
const HI = 0x7a;

const codePoints = (s: string): number[] => Array.from(s, (c) => c.codePointAt(0)!);

/** SQLite's BINARY order for TEXT: by code point. */
export function compareKeys(a: string, b: string): number {
  const x = codePoints(a);
  const y = codePoints(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

/**
 * A string `m` with `a < m < b` (`b` null: no upper bound) that is not a prefix of `b`, so `m` plus
 * any suffix stays between them too. Null when none is short enough, or `a` is not below `b`.
 */
function between(a: number[], b: number[] | null): number[] | null {
  const out: number[] = [];
  let upper = b;
  for (let i = 0; out.length < RANK_MAX; i++) {
    const ca = i < a.length ? a[i]! : null;
    if (upper !== null && i >= upper.length) return null; // b ran out first: a >= b
    const cb = upper === null ? null : upper[i]!;
    if (ca !== null && ca === cb) {
      out.push(ca);
      continue;
    }
    if (ca !== null && cb !== null && ca > cb) return null; // a > b
    // Past the end of a, never end on LO: a key ending in LO would leave nothing below it.
    const lo = ca === null ? LO + 1 : Math.max(ca + 1, LO);
    const hi = cb === null ? HI : Math.min(cb - 1, HI);
    if (lo <= hi) {
      out.push((lo + hi) >> 1);
      return out;
    }
    if (ca !== null) {
      // No room here: keep a's character (now below b for good) and find room further along a.
      out.push(ca);
      upper = null;
    } else if (cb === LO || cb === LO + 1) {
      // Past the end of a with b at LO or just above it: step down to LO and look further on.
      out.push(LO);
      if (cb === LO + 1) upper = null;
    } else return null; // b continues below LO (rare): the caller renumbers
  }
  return null;
}

/**
 * Keys for `ids` (in their new order) between the neighbours `prev` and `next` (null: the start or the
 * end of the set), or null when one would pass `RANK_MAX` (the caller renumbers the set instead). The
 * middle photo is placed first and each half recursively, so 90 photos add about 7 characters, not 90.
 */
export function keysBetween(prev: string | null, next: string | null, ids: readonly string[]): string[] | null {
  const fill = (a: number[], b: number[] | null, part: readonly string[]): string[] | null => {
    if (part.length === 0) return [];
    const mid = part.length >> 1;
    const m = between(a, b);
    if (!m) return null;
    const key = `${String.fromCodePoint(...m)}|${part[mid]}`;
    // Left of `key`: below `m` itself (not a prefix of it), so below `m|…` too.
    const left = fill(a, m, part.slice(0, mid));
    const right = left && fill(codePoints(key), b, part.slice(mid + 1));
    return left && right ? [...left, key, ...right] : null;
  };
  return fill(codePoints(prev ?? ''), next === null ? null : codePoints(next), ids);
}

/**
 * The upper bound of a drop at the end of a set: before the uploads' `d|` keys when the last photo is
 * below them, so later uploads still land after it; else none.
 */
export function endBound(prev: string | null): string | null {
  return prev === null || compareKeys(prev, UPLOADS_PREFIX) < 0 ? UPLOADS_PREFIX : null;
}

/** The key a renumber gives the photo at `place` (1-based) of its set: the SQL's reference. */
export function renumberedKey(place: number, id: string): string {
  return `c|${String(place).padStart(RANK_WIDTH, '0')}|${id}`;
}
