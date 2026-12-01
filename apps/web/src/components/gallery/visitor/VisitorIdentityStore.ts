import type { IdentifyMode } from '@/lib/proofing/parseVisitorInput';

import type { IdentifyInput, IdentifyResult, IdentityMe, IdentityPort, IdentitySnapshot } from './identity';

/**
 * The identity port of a gallery without hearts (plan p09 D9.4: a sharing gallery downloads): the same
 * identify route and dialog as Phase 7, without the proofing store. Outside React
 * (`useSyncExternalStore`); `fetch` and `reload` are injected (tests).
 */
export type VisitorIdentityDeps = { fetch: typeof fetch; reload: () => void };

type Envelope<T> = { data?: T; errorCode?: string; details?: { message?: string; field?: string } };
const FALLBACK = 'Something went wrong. Try again.';

export class VisitorIdentityStore implements IdentityPort {
  private snapshot: IdentitySnapshot;
  private readonly listeners = new Set<() => void>();
  private asked: ((ok: boolean) => void)[] = [];

  constructor(
    private readonly input: { slug: string; identify: IdentifyMode; turnstileSiteKey: string; me: IdentityMe | null },
    private readonly deps: VisitorIdentityDeps,
  ) {
    this.snapshot = { identify: null, me: input.me ? { name: input.me.name, email: input.me.email } : null };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): IdentitySnapshot => this.snapshot;

  private set(patch: Partial<IdentitySnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  get identifyMode(): IdentifyMode {
    return this.input.identify;
  }

  get turnstileSiteKey(): string {
    return this.input.turnstileSiteKey;
  }

  askIdentity(kind: 'first' | 'more'): Promise<boolean> {
    return new Promise((resolve) => {
      this.asked.push(resolve);
      this.set({ identify: kind });
    });
  }

  private answer(ok: boolean): void {
    const asked = this.asked;
    this.asked = [];
    for (const resolve of asked) resolve(ok);
  }

  async identify(input: IdentifyInput): Promise<IdentifyResult> {
    const more = this.snapshot.identify === 'more';
    let res: Response;
    try {
      res = await this.deps.fetch(`/api/g/${encodeURIComponent(this.input.slug)}/visitor`, {
        method: more ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        credentials: 'same-origin',
      });
    } catch {
      return { ok: false, field: null, message: 'You seem to be offline. Try again.' };
    }
    const body = (await res.json().catch(() => ({}))) as Envelope<{ me?: IdentityMe } & Partial<IdentityMe>>;
    if (res.status === 401 && body.errorCode === 'GALLERY_LOCKED') {
      this.deps.reload();
      return { ok: false, field: null, message: 'Enter the gallery password first.' };
    }
    if (res.status !== 200 || !body.data) {
      return { ok: false, field: body.details?.field ?? null, message: body.details?.message ?? (res.status === 429 ? 'Too many tries. Try again later.' : FALLBACK) };
    }
    const who = more ? body.data : body.data.me;
    this.set({ identify: null, me: { name: who?.name ?? null, email: who?.email ?? null } });
    this.answer(true);
    return { ok: true };
  }

  cancelIdentify(): void {
    this.set({ identify: null });
    this.answer(false);
  }
}
