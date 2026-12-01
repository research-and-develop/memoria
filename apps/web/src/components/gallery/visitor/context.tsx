'use client';

import { createContext, useContext, useSyncExternalStore } from 'react';

import type { IdentityPort, IdentitySnapshot } from './identity';

/** The page's identity port (p09 D9.4): the proofing store, or the downloads-only visitor store; null when neither. */
const IdentityContext = createContext<IdentityPort | null>(null);

export const IdentityProvider = IdentityContext.Provider;

export function useIdentityPort(): IdentityPort | null {
  return useContext(IdentityContext);
}

const NONE = () => () => {};
const nothing = () => null;

export function useIdentity(): IdentitySnapshot | null {
  const port = useIdentityPort();
  return useSyncExternalStore(port?.subscribe ?? NONE, port?.getSnapshot ?? nothing, port?.getSnapshot ?? nothing);
}
