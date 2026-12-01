import { describe, expect, it } from 'vitest';
import {
  entryOverhead,
  estimateParts,
  isPhone,
  MB,
  PART_BYTES_DESKTOP,
  PART_BYTES_PHONE,
  partLimit,
  plannedBytes,
  planParts,
  UNKNOWN_FILE_BYTES,
  zipMode,
  type ZipDevice,
} from './parts';

const desktopChrome: ZipDevice = { savePicker: true, maxTouchPoints: 0, shortSide: 1080 };
const desktopFirefox: ZipDevice = { savePicker: false, maxTouchPoints: 0, shortSide: 1080 };
const touchLaptop: ZipDevice = { savePicker: true, maxTouchPoints: 10, shortSide: 900 };
const iPad: ZipDevice = { savePicker: false, maxTouchPoints: 5, shortSide: 820 };
const iPhone: ZipDevice = { savePicker: false, maxTouchPoints: 5, shortSide: 390 };
const androidChrome: ZipDevice = { savePicker: false, maxTouchPoints: 5, shortSide: 412 };
const phoneWithPicker: ZipDevice = { savePicker: true, maxTouchPoints: 5, shortSide: 412 };

describe('where a ZIP goes', () => {
  it.each([
    ['desktop Chrome', desktopChrome, 'stream', PART_BYTES_DESKTOP, false],
    ['desktop Firefox or Safari', desktopFirefox, 'parts', PART_BYTES_DESKTOP, false],
    ['a touch laptop with the picker', touchLaptop, 'stream', PART_BYTES_DESKTOP, false],
    ['an iPad', iPad, 'parts', PART_BYTES_DESKTOP, false],
    ['an iPhone', iPhone, 'parts', PART_BYTES_PHONE, true],
    ['Chrome on Android', androidChrome, 'parts', PART_BYTES_PHONE, true],
    ['a phone that claims the picker', phoneWithPicker, 'parts', PART_BYTES_PHONE, true],
  ] as const)('%s → %s, parts of %d bytes', (_name, device, mode, limit, phone) => {
    expect(zipMode(device)).toBe(mode);
    expect(partLimit(device)).toBe(limit);
    expect(isPhone(device)).toBe(phone);
  });

  it('parts are ≤ 500 MB on a desktop and ≤ 200 MB on a phone', () => {
    expect([PART_BYTES_DESKTOP, PART_BYTES_PHONE]).toEqual([500 * MB, 200 * MB]);
  });
});

describe('planParts', () => {
  it.each([
    ['nothing', [], 500, []],
    ['all in one part', [100, 200, 200], 500, [[0, 1, 2]]],
    ['exactly full', [250, 250, 1], 500, [[0, 1], [2]]],
    ['cut where the next would overflow', [300, 300, 100, 300], 500, [[0], [1, 2], [3]]],
    ['a file larger than a part gets its own', [100, 900, 100], 500, [[0], [1], [2]]],
    ['a large first file', [900, 100], 500, [[0], [1]]],
    ['zero-byte files fit anywhere', [500, 0, 0], 500, [[0, 1, 2]]],
  ] as const)('%s', (_name, sizes, limit, expected) => {
    expect(planParts(sizes, limit)).toEqual(expected);
  });

  it('800 photos of 25 MB at 500 MB per part → 40 parts of 20; at 200 MB → 100 parts of 8', () => {
    const sizes = Array.from({ length: 800 }, () => 25 * MB);
    expect(planParts(sizes, PART_BYTES_DESKTOP).map((p) => p.length)).toEqual(Array(40).fill(20));
    expect(planParts(sizes, PART_BYTES_PHONE).map((p) => p.length)).toEqual(Array(100).fill(8));
  });

  it.each([
    [0, 500, 1],
    [1, 500, 1],
    [500, 500, 1],
    [501, 500, 2],
    [1999, 500, 4],
  ])('estimateParts(%d, %d) = %d', (total, limit, parts) => {
    expect(estimateParts(total, limit)).toBe(parts);
  });
});

describe('sizes', () => {
  it.each([
    [1234, 1234],
    [0, 0],
    [null, UNKNOWN_FILE_BYTES],
    [-1, UNKNOWN_FILE_BYTES],
    [Number.NaN, UNKNOWN_FILE_BYTES],
  ])('plannedBytes(%s) = %d', (bytes, planned) => {
    expect(plannedBytes(bytes)).toBe(planned);
  });

  it('an entry costs its headers twice its path', () => {
    expect(entryOverhead(10)).toBe(148);
  });
});
