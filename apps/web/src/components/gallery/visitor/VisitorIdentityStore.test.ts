import { describe, expect, it, vi } from 'vitest';

import { VisitorIdentityStore } from './VisitorIdentityStore';

/** The identity of a downloads-only gallery (plan p09 D9.4): the same identify route as Phase 7. */
function harness(answers: Response[], me: { name: string | null; email: string | null } | null = null) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const reload = vi.fn();
  const store = new VisitorIdentityStore(
    { slug: 's-1', identify: 'name', turnstileSiteKey: 'k', me },
    {
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, method: init.method ?? 'GET', body: JSON.parse(init.body as string) });
        return answers.shift() ?? Response.json({}, { status: 500 });
      }) as typeof fetch,
      reload,
    },
  );
  return { store, calls, reload };
}

describe('VisitorIdentityStore', () => {
  it('asked for a download: the dialog opens; the answer POSTs (Turnstile), sets me and resolves true', async () => {
    const h = harness([Response.json({ data: { me: { name: 'Maria', email: null, favourites: [] } } })]);
    const asked = h.store.askIdentity('first');
    expect(h.store.getSnapshot().identify).toBe('first');
    expect(await h.store.identify({ name: 'Maria', turnstileToken: 't' })).toEqual({ ok: true });
    expect(await asked).toBe(true);
    expect(h.calls).toEqual([{ url: '/api/g/s-1/visitor', method: 'POST', body: { name: 'Maria', turnstileToken: 't' } }]);
    expect(h.store.getSnapshot()).toEqual({ identify: null, me: { name: 'Maria', email: null } });
  });

  it('more (the gallery now asks for an email): PATCH, prefilled me updated', async () => {
    const h = harness([Response.json({ data: { name: 'Maria', email: 'm@example.com' } })], { name: 'Maria', email: null });
    const asked = h.store.askIdentity('more');
    await h.store.identify({ name: 'Maria', email: 'm@example.com' });
    expect(await asked).toBe(true);
    expect(h.calls[0]).toMatchObject({ method: 'PATCH' });
    expect(h.store.getSnapshot().me).toEqual({ name: 'Maria', email: 'm@example.com' });
  });

  it('a refused answer keeps the dialog with the message; cancel resolves false; GALLERY_LOCKED reloads', async () => {
    const h = harness([
      Response.json({ errorCode: 'INVALID_PARAMS', details: { message: 'Enter your name.', field: 'name' } }, { status: 400 }),
      Response.json({ errorCode: 'GALLERY_LOCKED' }, { status: 401 }),
    ]);
    const asked = h.store.askIdentity('first');
    expect(await h.store.identify({ name: '' })).toEqual({ ok: false, field: 'name', message: 'Enter your name.' });
    expect(h.store.getSnapshot().identify).toBe('first');
    await h.store.identify({ name: 'Maria' });
    expect(h.reload).toHaveBeenCalled();
    h.store.cancelIdentify();
    expect(await asked).toBe(false);
    expect(h.store.getSnapshot().identify).toBeNull();
  });
});
