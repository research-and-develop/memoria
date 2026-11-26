'use client';

import { useState } from 'react';

import { Button } from '@repo/ui/button';
import { Caption } from '@repo/ui/typography';

import { qrPng, qrSvgFile } from '@/lib/qr/qrImage';

/** Hands the browser a file to save. */
function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The gallery link's QR code as files (plan p05 T5.13, Open question 16f): a PNG of about 1024 px
 * for messages and an SVG for print, both black on white, named after the gallery's slug.
 */
export function QrDownloads({ url, slug }: { url: string; slug: string }) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => {
            const png = await qrPng(url, document.createElement('canvas'));
            setNote(png ? null : 'This browser cannot make the PNG. Download the SVG instead.');
            if (png) save(png, `${slug}-qr.png`);
          }}
        >
          Download PNG
        </Button>
        <Button variant="ghost" size="sm" onClick={() => save(new Blob([qrSvgFile(url)], { type: 'image/svg+xml' }), `${slug}-qr.svg`)}>
          Download SVG
        </Button>
      </div>
      {note ? <Caption role="status">{note}</Caption> : null}
    </div>
  );
}
