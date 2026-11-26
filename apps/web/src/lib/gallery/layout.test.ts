import { describe, expect, it } from 'vitest';

import { galleryLayout, gridMetrics, justifiedLayout, masonryLayout, squareLayout, type Box, type Size } from './layout';

const L: Size = { w: 300, h: 200 }; // 3:2 landscape
const P: Size = { w: 200, h: 300 }; // 2:3 portrait
const S: Size = { w: 100, h: 100 };
const PANO: Size = { w: 1000, h: 100 }; // 10:1

const rows = (boxes: Box[]) => [...new Set(boxes.map((b) => b.y))];
const right = (b: Box) => b.x + b.w;

describe('justifiedLayout', () => {
  it.each([
    // [label, items, width, gap, target, expected row sizes]
    ['two landscapes fill a row', [L, L, L], 600, 0, 250, [2, 1]],
    ['a row closes at the target height', [S, S, S, S, S], 300, 0, 100, [3, 2]],
    ['a panorama takes a row alone', [PANO, S, S], 600, 0, 200, [1, 2]],
    ['portraits need more per row', [P, P, P, P], 400, 0, 200, [3, 1]],
  ])('%s', (_label, items, width, gap, targetHeight, sizes) => {
    const { boxes } = justifiedLayout(items, { width, gap, targetHeight });
    const ys = rows(boxes);
    expect(ys.map((y) => boxes.filter((b) => b.y === y).length)).toEqual(sizes);
  });

  it('a full row fills the width exactly (gaps included) at a height ≤ the target', () => {
    const { boxes } = justifiedLayout([L, P, L, S, L], { width: 700, gap: 8, targetHeight: 200 });
    const first = boxes.filter((b) => b.y === 0);
    expect(right(first.at(-1)!)).toBeCloseTo(700, 6);
    for (const b of first) expect(b.h).toBeLessThanOrEqual(200);
    for (let i = 1; i < first.length; i++) expect(first[i]!.x).toBeCloseTo(right(first[i - 1]!) + 8, 6);
  });

  it('the last row is not stretched: target height, short of the width', () => {
    const { boxes, height } = justifiedLayout([L, L, L], { width: 600, gap: 0, targetHeight: 250 });
    const last = boxes[2]!;
    expect(last.h).toBe(250);
    expect(right(last)).toBeLessThan(600);
    expect(height).toBeCloseTo(boxes[0]!.h + 250, 6);
  });

  it('keeps the order: every box is to the right of, or below, the one before', () => {
    const { boxes } = justifiedLayout([L, P, S, L, P, PANO, S], { width: 500, gap: 4, targetHeight: 160 });
    for (let i = 1; i < boxes.length; i++) {
      const [a, b] = [boxes[i - 1]!, boxes[i]!];
      expect(b.y > a.y || (b.y === a.y && b.x > a.x)).toBe(true);
    }
  });

  it.each([
    ['no photos', [], 600],
    ['no width yet', [L], 0],
  ])('%s → empty', (_label, items, width) => {
    expect(justifiedLayout(items, { width, gap: 4, targetHeight: 200 })).toEqual({ boxes: [], height: 0 });
  });

  it('one photo: at the target height', () => {
    expect(justifiedLayout([L], { width: 1000, gap: 4, targetHeight: 200 })).toEqual({ boxes: [{ x: 0, y: 0, w: 300, h: 200 }], height: 200 });
  });

  it('a broken size reads as a square', () => {
    const { boxes } = justifiedLayout([{ w: 0, h: 0 }], { width: 1000, gap: 0, targetHeight: 100 });
    expect(boxes[0]).toEqual({ x: 0, y: 0, w: 100, h: 100 });
  });

  it('a wider box re-flows into fewer rows', () => {
    const items = [L, P, L, S, L, P, L, S];
    const narrow = rows(justifiedLayout(items, { width: 400, gap: 4, targetHeight: 150 }).boxes).length;
    const wide = rows(justifiedLayout(items, { width: 1200, gap: 4, targetHeight: 150 }).boxes).length;
    expect(wide).toBeLessThan(narrow);
  });
});

describe('masonryLayout', () => {
  it('fills the shortest column, the leftmost on a tie (reading order row by row)', () => {
    const { boxes } = masonryLayout([P, L, L, S], { width: 200, gap: 0, columns: 2 });
    // Columns 100 wide: P → col 0 (to 150); L → col 1 (to 66.7); L → col 1 again (to 133.3); S → col 1 (133.3 < 150).
    expect(boxes.map((b) => b.x)).toEqual([0, 100, 100, 100]);
    expect(boxes[0]).toEqual({ x: 0, y: 0, w: 100, h: 150 });
    expect(boxes[2]!.y).toBeCloseTo(100 / 1.5, 6);
  });

  it('the first row is the first photos, left to right', () => {
    const { boxes } = masonryLayout([L, P, S, L], { width: 416, gap: 8, columns: 4 });
    expect(boxes.map((b) => b.y)).toEqual([0, 0, 0, 0]);
    expect(boxes.map((b) => b.x)).toEqual([0, 106, 212, 318]);
  });

  it('height = the tallest column, without a trailing gap', () => {
    const { height } = masonryLayout([S, S, S], { width: 208, gap: 8, columns: 2 });
    expect(height).toBe(100 + 8 + 100);
  });

  it('no photos → height 0', () => {
    expect(masonryLayout([], { width: 400, gap: 8, columns: 3 })).toEqual({ boxes: [], height: 0 });
  });
});

describe('squareLayout', () => {
  it.each([
    [0, 0],
    [1, 100],
    [3, 100],
    [4, 208],
  ])('%i photos in 3 columns → height %i', (count, height) => {
    const { boxes, height: h } = squareLayout(Array(count).fill(L), { width: 316, gap: 8, columns: 3 });
    expect(h).toBe(height);
    for (const b of boxes) expect(b.w).toBe(b.h);
  });

  it('cells in reading order', () => {
    const { boxes } = squareLayout([L, P, S, L], { width: 316, gap: 8, columns: 3 });
    expect(boxes.map((b) => [b.x, b.y])).toEqual([
      [0, 0],
      [108, 0],
      [216, 0],
      [0, 108],
    ]);
  });
});

describe('gridMetrics and galleryLayout', () => {
  it.each([
    [360, 2],
    [639, 2],
    [640, 3],
    [1024, 4],
    [1600, 5],
  ])('%i px → %i columns', (width, columns) => {
    expect(gridMetrics(width).columns).toBe(columns);
  });

  it.each(['justified', 'masonry', 'square'] as const)('%s: every box inside the width', (kind) => {
    const { boxes } = galleryLayout(kind, [L, P, S, PANO, L, P], 360);
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(right(b)).toBeLessThanOrEqual(360 + 1e-6);
    }
  });
});
