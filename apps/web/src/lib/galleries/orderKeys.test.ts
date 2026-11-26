import { describe, expect, it } from 'vitest';

import { compareKeys, endBound, keysBetween, RANK_MAX, renumberedKey, UPLOADS_PREFIX } from './orderKeys';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ids = (count: number, from = 1) => Array.from({ length: count }, (_, i) => id(from + i));
const KEY_MAX = 200; // ck_photos_keys

/** Every key strictly between the bounds, strictly increasing, within the column's limit. */
function expectOrdered(prev: string | null, next: string | null, keys: string[]) {
  const all = [...(prev === null ? [] : [prev]), ...keys, ...(next === null ? [] : [next])];
  for (let i = 1; i < all.length; i++) expect(compareKeys(all[i - 1]!, all[i]!), `${all[i - 1]} < ${all[i]}`).toBeLessThan(0);
  for (const k of keys) expect([...k].length).toBeLessThanOrEqual(KEY_MAX);
}

describe('compareKeys (SQLite BINARY: code points)', () => {
  it.each([
    ['a', 'b', -1],
    ['a', 'ab', -1],
    ['c|000001|x', 'c|000002|x', -1],
    ['c|z', 'd|', -1],
    // A character above U+FFFF sorts after U+FFFD by code point (JavaScript's < says the opposite).
    ['�', '\u{1F600}', -1],
  ])('%j vs %j', (a, b, sign) => {
    expect(Math.sign(compareKeys(a, b))).toBe(sign);
    expect(Math.sign(compareKeys(b, a))).toBe(-sign);
  });
});

describe('keysBetween', () => {
  it.each([
    ['an empty set', null, null],
    ['the start of a set', null, renumberedKey(1, id(90))],
    ['the end, before the uploads', renumberedKey(7, id(90)), UPLOADS_PREFIX],
    ['two renumbered neighbours', renumberedKey(1, id(90)), renumberedKey(2, id(91))],
    ['two uploads with names one apart', `d|img_0000000001.jpg|~|${id(90)}`, `d|img_0000000002.jpg|~|${id(91)}`],
    ['after the last upload', `d|zz.jpg|~|${id(90)}`, null],
    ['a filename with ~, a space and Cyrillic', `d|~ фото.jpg|~|${id(90)}`, `d|~ фото1.jpg|~|${id(91)}`],
    ['a neighbour that is the other plus more', `c|5|${id(90)}`, `c|5|${id(90)}1`],
  ])('%s: 1, 2 and 90 photos land strictly between, in order', (_label, prev, next) => {
    for (const n of [1, 2, 90]) {
      const keys = keysBetween(prev, next, ids(n));
      expect(keys).not.toBeNull();
      expect(keys).toHaveLength(n);
      expectOrdered(prev, next, keys!);
      keys!.forEach((k, i) => expect(k.endsWith(`|${id(i + 1)}`)).toBe(true));
    }
  });

  it('90 photos at once stay short (the middle first, then each half)', () => {
    const keys = keysBetween(renumberedKey(1, id(90)), renumberedKey(2, id(91)), ids(90))!;
    expect(Math.max(...keys.map((k) => k.length - 37))).toBeLessThanOrEqual(20);
  });

  it.each([
    ['bounds the wrong way round', renumberedKey(2, id(1)), renumberedKey(1, id(1))],
    ['equal bounds', renumberedKey(2, id(1)), renumberedKey(2, id(1))],
    ['no string between a key and the key plus the lowest character', 'c|5|x', 'c|5|x0'],
    ['a neighbour too long to follow', `${'x'.repeat(RANK_MAX)}a`, `${'x'.repeat(RANK_MAX)}b`],
  ])('%s → null (the set is renumbered instead)', (_label, prev, next) => {
    expect(keysBetween(prev, next, ids(1))).toBeNull();
  });

  it('any two neighbours (fuzzed: spaces, separators, ~, Cyrillic, emoji): null or strictly between', () => {
    const alphabet = [' ', '!', '-', '0', '1', '9', 'U', 'z', '|', '~', 'ф', '\u{1F600}'];
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const word = () => Array.from({ length: 1 + rand(6) }, () => alphabet[rand(alphabet.length)]).join('');
    let made = 0;
    for (let i = 0; i < 2000; i++) {
      const [x, y] = [word(), word()].sort(compareKeys);
      const prev = rand(5) === 0 ? null : x!;
      const next = rand(5) === 0 ? null : y!;
      if (prev !== null && next !== null && compareKeys(prev, next) >= 0) continue;
      const keys = keysBetween(prev, next, ids(1 + rand(5)));
      if (keys) {
        made += 1;
        expectOrdered(prev, next, keys);
      }
    }
    expect(made).toBeGreaterThan(1500);
  });

  it('200 drops into the same gap: the keys stay valid and the order holds; a too-long key renumbers', () => {
    // The set: A, B. Each drop puts a new photo right after A, before whatever follows A now.
    let order = [id(1), id(2)];
    let keys = new Map(order.map((p, i) => [p, renumberedKey(i + 1, p)]));
    let renumbers = 0;
    for (let n = 0; n < 200; n++) {
      const photo = id(1000 + n);
      const made = keysBetween(keys.get(order[0]!)!, keys.get(order[1]!)!, [photo]);
      order = [order[0]!, photo, ...order.slice(1)];
      if (made) keys.set(photo, made[0]!);
      else {
        renumbers += 1;
        keys = new Map(order.map((p, i) => [p, renumberedKey(i + 1, p)]));
      }
      const sorted = [...keys.entries()].sort((x, y) => compareKeys(x[1], y[1])).map(([p]) => p);
      expect(sorted).toEqual(order);
      for (const k of keys.values()) expect(k.length).toBeLessThanOrEqual(KEY_MAX);
    }
    // About one character per six drops: 200 drops never reach the limit.
    expect(renumbers).toBe(0);
    expect(Math.max(...[...keys.values()].map((k) => k.length))).toBeLessThan(RANK_MAX);
  });

  it('1000 drops into the same gap renumber a few times and never break the order', () => {
    let order = [id(1), id(2)];
    let keys = new Map(order.map((p, i) => [p, renumberedKey(i + 1, p)]));
    let renumbers = 0;
    for (let n = 0; n < 1000; n++) {
      const photo = id(10_000 + n);
      const made = keysBetween(keys.get(order[0]!)!, keys.get(order[1]!)!, [photo]);
      order = [order[0]!, photo, ...order.slice(1)];
      if (made) keys.set(photo, made[0]!);
      else {
        renumbers += 1;
        keys = new Map(order.map((p, i) => [p, renumberedKey(i + 1, p)]));
      }
    }
    expect([...keys.entries()].sort((x, y) => compareKeys(x[1], y[1])).map(([p]) => p)).toEqual(order);
    expect(renumbers).toBeGreaterThan(0);
    expect(renumbers).toBeLessThan(10);
  });
});

describe('endBound', () => {
  it.each([
    [null, UPLOADS_PREFIX],
    [renumberedKey(3, id(1)), UPLOADS_PREFIX],
    [`d|img.jpg|~|${id(1)}`, null],
    [`q|${id(1)}`, null],
  ])('%j → %j', (prev, bound) => {
    expect(endBound(prev)).toBe(bound);
  });
});

describe('renumberedKey', () => {
  it('fixed width, so text order is place order', () => {
    expect(renumberedKey(9, id(1))).toBe(`c|000009|${id(1)}`);
    expect(compareKeys(renumberedKey(9, id(2)), renumberedKey(10, id(1)))).toBeLessThan(0);
  });
});
