import type { IdentifyMode } from '@/lib/proofing/parseVisitorInput';

/**
 * Who the visitor is, for every feature that asks (plan p07 D7.3, D7.23; p09 D9.4): one identity per
 * gallery and browser. `IdentifyDialog` reads this port, and so does the download store, which asks
 * and then retries. On a gallery with hearts the `ProofingStore` is the port (its hearts wait for the
 * same answer); on a gallery with downloads only, `VisitorIdentityStore` is.
 */
export type IdentityMe = { name: string | null; email: string | null };
export type IdentitySnapshot = { identify: 'first' | 'more' | null; me: IdentityMe | null };

export type IdentifyInput = { name?: string; email?: string; contact?: string; turnstileToken?: string };
export type IdentifyResult = { ok: true } | { ok: false; field: string | null; message: string };

export interface IdentityPort {
  subscribe(listener: () => void): () => void;
  getSnapshot(): IdentitySnapshot;
  /** What the gallery asks (`settings.identify`). */
  readonly identifyMode: IdentifyMode;
  /** The identify dialog's Turnstile (the first time only). */
  readonly turnstileSiteKey: string;
  /** The dialog's answer: POST the first time (Turnstile), PATCH what is missing after that. */
  identify(input: IdentifyInput): Promise<IdentifyResult>;
  cancelIdentify(): void;
  /** Open the dialog for another feature; true once they answer, false if they cancel. */
  askIdentity(kind: 'first' | 'more'): Promise<boolean>;
}
