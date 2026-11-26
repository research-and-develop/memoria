/**
 * The client gallery's three grids (plan p06 D6.15), computed in the browser from the known sizes:
 * pure, so the photos never shift and the server's order is kept (never re-sorted here).
 *
 * - justified: rows of a common height filling the width; a row closes as soon as its height falls
 *   to the target; the last row keeps the target height (never stretched); a photo too wide for the
 *   target (a panorama) takes a row of its own at the full width.
 * - masonry: fixed columns, each photo into the shortest one (the leftmost on a tie), so the reading
 *   order stays row by row.
 * - square: fixed columns of square cells (the photo cropped to cover).
 *
 * Positions are in CSS pixels inside a box of `width`; `height` is the box's total height.
 */
export type GridKind = 'justified' | 'masonry' | 'square';
export type Size = { w: number; h: number };
export type Box = { x: number; y: number; w: number; h: number };
export type GridLayout = { boxes: Box[]; height: number };

export type LayoutOptions = { width: number; gap: number };

/** A safe aspect ratio: a broken size (0, negative, NaN) reads as a square. */
function aspect({ w, h }: Size): number {
  return w > 0 && h > 0 && Number.isFinite(w / h) ? w / h : 1;
}

export function justifiedLayout(items: readonly Size[], { width, gap, targetHeight }: LayoutOptions & { targetHeight: number }): GridLayout {
  const boxes: Box[] = [];
  if (width <= 0 || items.length === 0) return { boxes, height: 0 };
  let y = 0;
  let row: number[] = [];
  let sum = 0;

  const place = (indexes: number[], height: number) => {
    let x = 0;
    for (const i of indexes) {
      const w = aspect(items[i]!) * height;
      boxes[i] = { x, y, w, h: height };
      x += w + gap;
    }
    y += height + gap;
  };

  for (let i = 0; i < items.length; i++) {
    row.push(i);
    sum += aspect(items[i]!);
    // The height at which this row fills the width exactly.
    const height = (width - gap * (row.length - 1)) / sum;
    if (height <= targetHeight) {
      place(row, height);
      row = [];
      sum = 0;
    }
  }
  if (row.length > 0) place(row, targetHeight);
  return { boxes, height: Math.max(0, y - gap) };
}

/** The width of each of `columns` columns. */
function columnWidth(width: number, columns: number, gap: number): number {
  return Math.max(0, (width - gap * (columns - 1)) / columns);
}

export function masonryLayout(items: readonly Size[], { width, gap, columns }: LayoutOptions & { columns: number }): GridLayout {
  const cols = Math.max(1, Math.floor(columns));
  const colW = columnWidth(width, cols, gap);
  const heights = new Array<number>(cols).fill(0);
  const boxes = items.map((item) => {
    let shortest = 0;
    for (let c = 1; c < cols; c++) if (heights[c]! < heights[shortest]!) shortest = c;
    const h = colW / aspect(item);
    const box = { x: shortest * (colW + gap), y: heights[shortest]!, w: colW, h };
    heights[shortest] = heights[shortest]! + h + gap;
    return box;
  });
  return { boxes, height: items.length === 0 ? 0 : Math.max(...heights) - gap };
}

export function squareLayout(items: readonly Size[], { width, gap, columns }: LayoutOptions & { columns: number }): GridLayout {
  const cols = Math.max(1, Math.floor(columns));
  const side = columnWidth(width, cols, gap);
  const boxes = items.map((_, i) => ({ x: (i % cols) * (side + gap), y: Math.floor(i / cols) * (side + gap), w: side, h: side }));
  const rows = Math.ceil(items.length / cols);
  return { boxes, height: rows === 0 ? 0 : rows * side + (rows - 1) * gap };
}

/** Below this width the gallery is laid out for a phone (plan p06: two columns). */
export const PHONE_MAX = 640;

/** The grid's tokens by width: columns, gap and the justified row height. */
export function gridMetrics(width: number): { columns: number; gap: number; targetHeight: number } {
  if (width < PHONE_MAX) return { columns: 2, gap: 4, targetHeight: 150 };
  if (width < 1024) return { columns: 3, gap: 8, targetHeight: 220 };
  if (width < 1600) return { columns: 4, gap: 8, targetHeight: 260 };
  return { columns: 5, gap: 10, targetHeight: 300 };
}

/** The layout of a gallery's grid kind at a width. */
export function galleryLayout(kind: GridKind, items: readonly Size[], width: number): GridLayout {
  const { columns, gap, targetHeight } = gridMetrics(width);
  if (kind === 'justified') return justifiedLayout(items, { width, gap, targetHeight });
  if (kind === 'square') return squareLayout(items, { width, gap, columns });
  return masonryLayout(items, { width, gap, columns });
}
