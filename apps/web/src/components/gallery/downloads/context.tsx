'use client';

import { createContext, useContext, useSyncExternalStore } from 'react';

import type { DownloadStore, DownloadsSnapshot } from './store';

/** The page's download store (plan p09 T9.3), or null when the gallery offers no download. */
const DownloadsContext = createContext<DownloadStore | null>(null);

export const DownloadsProvider = DownloadsContext.Provider;

export function useDownloadStore(): DownloadStore | null {
  return useContext(DownloadsContext);
}

const NONE = () => () => {};
const nothing = () => null;

export function useDownloads(): DownloadsSnapshot | null {
  const store = useDownloadStore();
  return useSyncExternalStore(store?.subscribe ?? NONE, store?.getSnapshot ?? nothing, store?.getSnapshot ?? nothing);
}
