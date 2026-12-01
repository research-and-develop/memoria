'use client';

import { Button } from '@repo/ui/button';

import { DownloadIcon } from '../icons';
import { useDownloadStore, useDownloads } from './context';
import type { ZipScope } from './store';

/**
 * *Download all* (the header) and *Download set* (above a set's grid), plan p09 T9.3. They show only
 * once the ZIP panel has registered its runner, and call the store IN the click: Chromium's save picker
 * needs it (the store calls the runner's `prepare` synchronously).
 */
export function ZipButton({ scope, label }: { scope: ZipScope; label: string }) {
  const store = useDownloadStore();
  const state = useDownloads();
  if (!store || !state?.zipAvailable) return null;
  return (
    <Button variant="secondary" size="sm" onClick={() => store.startZip({ scope })}>
      <DownloadIcon className="size-4" />
      {label}
    </Button>
  );
}
