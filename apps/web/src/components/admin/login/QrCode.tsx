'use client';

import { qrModules, qrPathData } from '@/lib/qr/qrImage';

/**
 * A QR code as one SVG path, dark modules on a light ground with the
 * standard 4-module quiet zone (scanners need dark on light). Loaded with
 * `next/dynamic` only on the enrolment screens. `label` is its accessible name.
 */
export function QrCode({ value, label, size = 200 }: { value: string; label: string; size?: number }) {
  const modules = qrModules(value);
  const n = modules.length;
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${n} ${n}`}
      shapeRendering="crispEdges"
      className="h-auto max-w-full shrink-0 rounded-control border border-line"
    >
      <rect width={n} height={n} className="fill-surface" />
      <path d={qrPathData(modules)} className="fill-ink" />
    </svg>
  );
}
