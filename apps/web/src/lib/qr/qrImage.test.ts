import { describe, expect, it } from 'vitest';

import { QR_INKS } from '@repo/ui/theme/qr';

import { qrModules, qrPathData, qrPngSize, qrSvgFile } from './qrImage';

const URL_ = 'https://photos.example.com/g/maria-jonas-v7b4nkt4h4';

describe('qrImage', () => {
  it('the matrix is square with a 4-module light quiet zone on every side', () => {
    const m = qrModules(URL_);
    const n = m.length;
    expect(m.every((row) => row.length === n)).toBe(true);
    for (let i = 0; i < 4; i++) {
      expect(m[i]!.some(Boolean)).toBe(false);
      expect(m[n - 1 - i]!.some(Boolean)).toBe(false);
      expect(m.some((row) => row[i] || row[n - 1 - i])).toBe(false);
    }
  });

  it('the path draws one square per dark module', () => {
    expect(qrPathData([[false, true], [true, false]])).toBe('M1 0h1v1h-1zM0 1h1v1h-1z');
  });

  it('the SVG file stands alone: black on white, whatever the screen theme', () => {
    const svg = qrSvgFile(URL_);
    const n = qrModules(URL_).length;
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain(`viewBox="0 0 ${n} ${n}"`);
    expect(svg).toContain(`fill="${QR_INKS.light}"`);
    expect(svg).toContain(`fill="${QR_INKS.dark}"`);
    expect(QR_INKS).toEqual({ dark: '#000000', light: '#FFFFFF' });
  });

  it.each([
    [37, { scale: 28, edge: 1036 }],
    [41, { scale: 25, edge: 1025 }],
    [57, { scale: 18, edge: 1026 }],
    [2000, { scale: 1, edge: 2000 }],
  ])('a PNG of %i modules: whole pixels per module, about 1024 px', (n, expected) => {
    expect(qrPngSize(n)).toEqual(expected);
  });
});
