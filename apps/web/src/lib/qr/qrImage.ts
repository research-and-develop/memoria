import { encode } from 'uqr';

import { QR_INKS } from '@repo/ui/theme/qr';

/**
 * A QR code as data (plan p05 T5.13, Open question 16f): the module matrix with the standard
 * 4-module quiet zone, its SVG path, and the downloadable SVG and PNG. Pure but for `qrPng`, which
 * draws on a canvas it is given. `QrCode` (on screen) and the Share panel's downloads share it.
 */

/** Rows of modules (true = dark), the 4-module quiet zone included. */
export function qrModules(value: string): boolean[][] {
  return encode(value, { ecc: 'M', border: 4 }).data;
}

/** One SVG path of the dark modules, in module units. */
export function qrPathData(modules: readonly (readonly boolean[])[]): string {
  let d = '';
  modules.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) d += `M${x} ${y}h1v1h-1z`;
    });
  });
  return d;
}

/** The PNG's target edge; the module size is a whole number of pixels, so the edge is about this. */
export const QR_PNG_EDGE = 1024;

/** A standalone SVG file: black on white, scalable for print. */
export function qrSvgFile(value: string): string {
  const modules = qrModules(value);
  const n = modules.length;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n * 8}" height="${n * 8}" shape-rendering="crispEdges">` +
    `<rect width="${n}" height="${n}" fill="${QR_INKS.light}"/><path d="${qrPathData(modules)}" fill="${QR_INKS.dark}"/></svg>\n`
  );
}

/** The PNG's module size and edge: whole pixels per module, the edge as near 1024 as that allows. */
export function qrPngSize(moduleCount: number): { scale: number; edge: number } {
  const scale = Math.max(1, Math.round(QR_PNG_EDGE / moduleCount));
  return { scale, edge: moduleCount * scale };
}

/** Draws the code on `canvas` (sized here) and returns it as a PNG; null when the browser cannot. */
export async function qrPng(value: string, canvas: HTMLCanvasElement): Promise<Blob | null> {
  const modules = qrModules(value);
  const { scale, edge } = qrPngSize(modules.length);
  canvas.width = edge;
  canvas.height = edge;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = QR_INKS.light;
  ctx.fillRect(0, 0, edge, edge);
  ctx.fillStyle = QR_INKS.dark;
  modules.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) ctx.fillRect(x * scale, y * scale, scale, scale);
    });
  });
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
