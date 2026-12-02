'use client';

import { Button } from '@repo/ui/button';

import { DownloadIcon } from '../icons';
import { useDownloadStore, useDownloads } from './context';
import type { ZipScope } from './store';

/**
 * *Download all* (the header), *Download set* (above a set's grid), plan p09 T9.3, and *Download my
 * favourites* (the review, T9.6). They show only once the ZIP panel has registered its runner, and call
 * the store IN the click: Chromium's save picker needs it (the store calls the runner's `prepare`
 * synchronously). `ready` (started in the click too) is awaited before the first page: the favourites
 * pass the hearts queue's flush.
 */
export function ZipButton({ scope, label, ready }: { scope: ZipScope; label: string; ready?: () => Promise<unknown> }) {
  const store = useDownloadStore();
  const state = useDownloads();
  if (!store || !state?.zipAvailable) return null;
  return (
    <Button variant="secondary" size="sm" onClick={() => store.startZip({ scope, ...(ready ? { ready: ready() } : {}) })}>
      <DownloadIcon className="size-4" />
      {label}
    </Button>
  );
}
