'use client';

import { createContext, useContext, useSyncExternalStore } from 'react';

import type { ProofingSnapshot, ProofingStore } from './store';

/** The page's proofing store (plan p07 D7.20), or null when proofing is off or a gallery has none. */
const ProofingContext = createContext<ProofingStore | null>(null);

export const ProofingProvider = ProofingContext.Provider;

export function useProofingStore(): ProofingStore | null {
  return useContext(ProofingContext);
}

const NONE = () => () => {};
const nothing = () => null;

/** The store's snapshot, re-rendering on change; null without a store. */
export function useProofing(): ProofingSnapshot | null {
  const store = useProofingStore();
  return useSyncExternalStore(store?.subscribe ?? NONE, store?.getSnapshot ?? nothing, store?.getSnapshot ?? nothing);
}
