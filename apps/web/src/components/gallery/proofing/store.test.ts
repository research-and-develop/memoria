import { describe, expect, it, vi } from 'vitest';

import type { ProofOp } from '@/lib/edge/gallery/proofOps';
import type { ViewProofing } from '@/lib/edge/gallery/view';
import type { VisitorState } from '@/lib/proofing/state';

import { enqueue, opKey, requeue, takeBatch } from './queue';
import { NOT_SAVED, ProofingStore, REFUSAL_MESSAGES, retouchKey, type ProofingDeps } from './store';

const PROOFING: ViewProofing = { mode: 'favourites', included: 50, notes: true, retouch: true, filenames: false, identify: 'name', readOnly: false, turnstileSiteKey: 'k' };
const ME: VisitorState = {
  name: 'Maria',
  email: null,
  selection: { submittedAt: null, reopenedAt: null, submitCount: 0, note: null },
  favourites: ['p0'],
  rejected: [],
  lists: [],
  retouch: {},
};
const p = (n: number) => `p${n}`;

type Call = { url: string; init: RequestInit; body: unknown };

/** Fake timers and a scripted fetch: each call takes the next answer (default: everything applied). */
function harness(over: { me?: VisitorState | null; proofing?: Partial<ViewProofing>; answers?: (Response | 'network')[] } = {}) {
  const timers: { fn: () => void; ms: number; id: number }[] = [];
  let nextId = 1;
  const calls: Call[] = [];
  const answers = [...(over.answers ?? [])];
  const reload = vi.fn();
  const deps: ProofingDeps = {
    fetch: (async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(init.body as string) : null;
      calls.push({ url, init, body });
      const next = answers.shift();
      if (next === 'network') throw new TypeError('network');
      return next ?? Response.json({ data: { applied: (body as { ops?: unknown[] })?.ops?.length ?? 0, refused: [], counts: { favourites: 0, rejected: 0 } } });
    }) as typeof fetch,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.push({ fn, ms, id });
      return id;
    },
    clearTimeout: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    reload,
  };
  const store = new ProofingStore({ slug: 's-1', proofing: { ...PROOFING, ...over.proofing }, me: over.me === undefined ? ME : over.me }, deps);
  /** Run the pending timer (the flush) and let its promise settle. */
  const tick = async () => {
    const t = timers.shift();
    t?.fn();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    return t?.ms;
  };
  return { store, calls, timers, tick, reload };
}

const proofCalls = (calls: Call[]) => calls.filter((c) => c.url === '/g/s-1/proof');

describe('the queue (D7.6)', () => {
  const confirmed = new Set(['p0']);
  const isConfirmed = (op: { op: string; photo: string; on?: boolean }) => op.op === 'heart' && op.on === confirmed.has(op.photo);

  it('the last op wins per target; an op that restores the confirmed state is dropped (an undo costs nothing)', () => {
    let q = enqueue(new Map(), { op: 'heart', photo: 'p1', on: true }, isConfirmed);
    q = enqueue(q, { op: 'heart', photo: 'p2', on: true }, isConfirmed);
    q = enqueue(q, { op: 'heart', photo: 'p1', on: false }, isConfirmed);
    expect([...q.values()]).toEqual([{ op: 'heart', photo: 'p2', on: true }]);
    q = enqueue(q, { op: 'heart', photo: 'p0', on: false }, isConfirmed);
    expect(q.size).toBe(2);
  });

  it('takes ≤ 50, and a failed batch goes back unless a newer op came', () => {
    let q: Map<string, { op: 'heart'; photo: string; on: boolean }> = new Map();
    for (let n = 1; n <= 60; n++) q.set(`heart|p${n}`, { op: 'heart', photo: p(n), on: true });
    const { batch, rest } = takeBatch(q);
    expect(batch).toHaveLength(50);
    expect(rest.size).toBe(10);
    const newer = enqueue(rest, { op: 'heart', photo: 'p1', on: false }, () => false);
    const back = requeue(newer, batch);
    expect(back.size).toBe(60);
    expect(back.get(opKey({ op: 'heart', photo: 'p1', on: true }))).toEqual({ op: 'heart', photo: 'p1', on: false });
  });

  it('a batch touches at most 3 named lists (the edge refuses more): a 4th list waits, in order (T7.11)', () => {
    const q = new Map<string, ProofOp>();
    const add = (op: ProofOp) => q.set(opKey(op), op);
    add({ op: 'list', list: 'l1', photo: 'p1', on: true });
    add({ op: 'list', list: 'l2', photo: 'p1', on: true });
    add({ op: 'heart', photo: 'p2', on: true });
    add({ op: 'list', list: 'l3', photo: 'p1', on: true });
    add({ op: 'list', list: 'l4', photo: 'p1', on: true });
    add({ op: 'list', list: 'l1', photo: 'p3', on: true });
    add({ op: 'heart', photo: 'p4', on: true });
    const { batch, rest } = takeBatch(q);
    expect(batch.map((o) => opKey(o))).toEqual(['list|l1|p1', 'list|l2|p1', 'heart|p2', 'list|l3|p1', 'list|l1|p3', 'heart|p4']);
    expect([...rest.keys()]).toEqual(['list|l4|p1']);
  });
});

describe('ProofingStore', () => {
  it('a heart is optimistic and flushes 800 ms after the last change, as one batch', async () => {
    const h = harness();
    h.store.toggleHeart(p(1));
    h.store.toggleHeart(p(2));
    expect(h.store.getSnapshot().favourites.has(p(1))).toBe(true);
    expect(h.store.getSnapshot().pending).toBe(2);
    expect(h.timers).toHaveLength(1);
    expect(await h.tick()).toBe(800);
    expect(proofCalls(h.calls)).toHaveLength(1);
    expect(proofCalls(h.calls)[0]!.body).toEqual({ v: 1, ops: [{ op: 'heart', photo: p(1), on: true }, { op: 'heart', photo: p(2), on: true }] });
    expect(h.store.getSnapshot().pending).toBe(0);
  });

  it('an undo before the flush sends nothing', async () => {
    const h = harness();
    h.store.toggleHeart(p(1));
    h.store.toggleHeart(p(1));
    expect(h.store.getSnapshot().pending).toBe(0);
    await h.tick();
    expect(proofCalls(h.calls)).toEqual([]);
  });

  it('flushes at once at 50 queued changes', async () => {
    const h = harness();
    for (let n = 1; n <= 50; n++) h.store.toggleHeart(p(n));
    await new Promise((r) => setTimeout(r, 0));
    expect(proofCalls(h.calls)).toHaveLength(1);
    expect((proofCalls(h.calls)[0]!.body as { ops: unknown[] }).ops).toHaveLength(50);
  });

  it('keepalive on hide', async () => {
    const h = harness();
    h.store.toggleHeart(p(1));
    await h.store.flush({ keepalive: true });
    expect(proofCalls(h.calls)[0]!.init.keepalive).toBe(true);
  });

  it('a refused heart rolls back with one message per reason', async () => {
    const refused = Response.json({ data: { applied: 1, refused: [{ i: 1, reason: 'photo' }], counts: { favourites: 2, rejected: 0 } } });
    const h = harness({ answers: [refused] });
    h.store.toggleHeart(p(1));
    h.store.toggleHeart(p(2));
    await h.tick();
    const snap = h.store.getSnapshot();
    expect(snap.favourites.has(p(1))).toBe(true);
    expect(snap.favourites.has(p(2))).toBe(false);
    expect(snap.message).toBe(REFUSAL_MESSAGES.photo);
  });

  it('a failed flush keeps the hearts and retries after 1, 5 and 15 s, then says so', async () => {
    const h = harness({ answers: ['network', new Response(null, { status: 503 }), 'network', 'network'] });
    h.store.toggleHeart(p(1));
    await h.tick();
    expect(h.timers[0]!.ms).toBe(1000);
    await h.tick();
    expect(h.timers[0]!.ms).toBe(5000);
    await h.tick();
    expect(h.timers[0]!.ms).toBe(15000);
    await h.tick();
    const snap = h.store.getSnapshot();
    expect(snap.failed).toBe(true);
    expect(snap.message).toBe(NOT_SAVED);
    expect(snap.favourites.has(p(1))).toBe(true);
    expect(snap.pending).toBe(1);
    // Try again: sent, and saved.
    h.store.retry();
    await new Promise((r) => setTimeout(r, 0));
    expect(h.store.getSnapshot()).toMatchObject({ failed: false, pending: 0 });
  });

  it('401 GALLERY_LOCKED reloads (the gate)', async () => {
    const h = harness({ answers: [Response.json({ errorCode: 'GALLERY_LOCKED' }, { status: 401 })] });
    h.store.toggleHeart(p(1));
    await h.tick();
    expect(h.reload).toHaveBeenCalled();
  });

  it('not identified: the first heart opens the dialog; identify applies it; cancel drops it', async () => {
    const h = harness({
      me: null,
      answers: [Response.json({ data: { me: { ...ME, favourites: [] } } })],
    });
    h.store.toggleHeart(p(3));
    expect(h.store.getSnapshot()).toMatchObject({ identify: 'first', pending: 0 });
    h.store.cancelIdentify();
    expect(h.store.getSnapshot().identify).toBeNull();
    h.store.toggleHeart(p(3));
    expect(await h.store.identify({ name: 'Maria', turnstileToken: 't' })).toEqual({ ok: true });
    expect(h.calls[0]).toMatchObject({ url: '/api/g/s-1/visitor', init: { method: 'POST' }, body: { name: 'Maria', turnstileToken: 't' } });
    expect(h.store.getSnapshot()).toMatchObject({ identify: null, pending: 1 });
    expect(h.store.getSnapshot().favourites.has(p(3))).toBe(true);
  });

  it('the gallery now asks for more (D7.23): the dialog in `more`, a PATCH', async () => {
    const h = harness({ proofing: { identify: 'email' }, answers: [Response.json({ data: { name: 'Maria', email: 'm@example.com' } })] });
    h.store.toggleHeart(p(1));
    expect(h.store.getSnapshot().identify).toBe('more');
    await h.store.identify({ email: 'm@example.com' });
    expect(h.calls[0]).toMatchObject({ url: '/api/g/s-1/visitor', init: { method: 'PATCH' } });
    expect(h.store.getSnapshot().me?.email).toBe('m@example.com');
    expect(h.store.getSnapshot().favourites.has(p(1))).toBe(true);
  });

  it('submit flushes first, then locks; hearts are then disabled; reopen unlocks', async () => {
    const submitted = { submittedAt: '2026-11-27T10:00:00.000Z', reopenedAt: null, submitCount: 1, note: 'Hi' };
    const h = harness({
      answers: [
        Response.json({ data: { applied: 1, refused: [], counts: { favourites: 2, rejected: 0 } } }),
        Response.json({ data: { selection: submitted, count: 2 } }),
        Response.json({ data: { selection: { ...submitted, submittedAt: null, reopenedAt: '2026-11-27T11:00:00.000Z' }, count: 2 } }),
      ],
    });
    h.store.toggleHeart(p(1));
    expect(await h.store.submit('Hi')).toBe(true);
    expect(h.calls.map((c) => c.url)).toEqual(['/g/s-1/proof', '/api/g/s-1/selection/submit']);
    expect(h.calls[1]!.body).toEqual({ note: 'Hi' });
    expect(h.store.locked).toBe(true);
    h.store.toggleHeart(p(2));
    expect(h.store.getSnapshot().favourites.has(p(2))).toBe(false);
    expect(await h.store.reopen()).toBe(true);
    expect(h.store.locked).toBe(false);
  });

  it('submit: 409 IDENTITY_REQUIRED opens the dialog; EMPTY_SELECTION shows its message', async () => {
    const h = harness({
      answers: [
        Response.json({ errorCode: 'IDENTITY_REQUIRED' }, { status: 409 }),
        Response.json({ errorCode: 'EMPTY_SELECTION', details: { message: 'Choose at least one photo first.' } }, { status: 400 }),
      ],
    });
    expect(await h.store.submit('')).toBe(false);
    expect(h.store.getSnapshot().identify).toBe('more');
    h.store.cancelIdentify();
    expect(await h.store.submit('')).toBe(false);
    expect(h.store.getSnapshot().message).toBe('Choose at least one photo first.');
  });

  it('as the identity port (p09 D9.4): askIdentity opens the dialog and resolves with the answer', async () => {
    const h = harness({ me: null, answers: [Response.json({ data: { me: { ...ME, favourites: [] } } })] });
    expect(h.store.identifyMode).toBe('name');
    const first = h.store.askIdentity('first');
    expect(h.store.getSnapshot().identify).toBe('first');
    await h.store.identify({ name: 'Maria', turnstileToken: 't' });
    expect(await first).toBe(true);
    const second = h.store.askIdentity('more');
    h.store.cancelIdentify();
    expect(await second).toBe(false);
  });

  describe('approval mode (D7.18)', () => {
    const approval = { proofing: { mode: 'approval' as const } };

    it('approve, then reject before the flush: one verdict op (the last), the sets follow at once', async () => {
      const h = harness({ ...approval, me: { ...ME, favourites: [] } });
      expect(h.store.verdictsShown).toBe(true);
      h.store.setVerdict(p(1), 'approve');
      expect(h.store.verdictOf(p(1))).toBe('approve');
      h.store.setVerdict(p(1), 'reject');
      const snap = h.store.getSnapshot();
      expect([snap.favourites.has(p(1)), snap.rejected.has(p(1))]).toEqual([false, true]);
      await h.tick();
      expect(proofCalls(h.calls)[0]!.body).toEqual({ v: 1, ops: [{ op: 'verdict', photo: p(1), value: 'reject' }] });
    });

    it('back to what the server holds before the flush sends nothing (an undo costs nothing)', async () => {
      const h = harness({ ...approval, me: { ...ME, favourites: [p(1)] } });
      h.store.setVerdict(p(1), 'reject');
      h.store.setVerdict(p(1), 'approve');
      expect(h.store.getSnapshot().pending).toBe(0);
      await h.tick();
      expect(proofCalls(h.calls)).toEqual([]);
    });

    it('a refused verdict (locked) rolls back to the confirmed one, with its message', async () => {
      const refused = Response.json({ data: { applied: 0, refused: [{ i: 0, reason: 'locked' }], counts: { favourites: 1, rejected: 0 } } });
      const h = harness({ ...approval, me: { ...ME, favourites: [p(1)] }, answers: [refused] });
      h.store.setVerdict(p(1), 'reject');
      await h.tick();
      expect(h.store.verdictOf(p(1))).toBe('approve');
      expect(h.store.getSnapshot().message).toBe(REFUSAL_MESSAGES.locked);
    });

    it('confirmed verdicts are kept: a later clear sends `none`', async () => {
      const h = harness({ ...approval, me: { ...ME, favourites: [], rejected: [p(2)] } });
      expect(h.store.verdictOf(p(2))).toBe('reject');
      h.store.setVerdict(p(2), 'none');
      await h.tick();
      expect(proofCalls(h.calls)[0]!.body).toEqual({ v: 1, ops: [{ op: 'verdict', photo: p(2), value: 'none' }] });
      expect(h.store.verdictOf(p(2))).toBe('none');
    });

    it('not identified: the dialog first, the verdict applied once they answer', async () => {
      const h = harness({ ...approval, me: null, answers: [Response.json({ data: { me: { ...ME, favourites: [] } } })] });
      h.store.setVerdict(p(3), 'approve');
      expect(h.store.getSnapshot().identify).toBe('first');
      expect(h.store.verdictOf(p(3))).toBe('none');
      await h.store.identify({ name: 'Maria', turnstileToken: 't' });
      expect(h.store.verdictOf(p(3))).toBe('approve');
      expect(h.store.getSnapshot().pending).toBe(1);
    });

    it('no verdicts in favourites mode, in a preview, or once submitted', () => {
      for (const over of [{ proofing: { mode: 'favourites' as const } }, { proofing: { mode: 'approval' as const, readOnly: true } }]) {
        const h = harness(over);
        h.store.setVerdict(p(1), 'approve');
        expect(h.store.verdictOf(p(1))).toBe('none');
      }
      const submitted = harness({ ...approval, me: { ...ME, favourites: [], selection: { ...ME.selection, submittedAt: '2026-12-01T10:00:00.000Z' } } });
      submitted.store.setVerdict(p(1), 'approve');
      expect(submitted.store.verdictOf(p(1))).toBe('none');
    });
  });

  it('no hearts in approval mode or a preview', () => {
    for (const proofing of [{ mode: 'approval' as const }, { readOnly: true }]) {
      const h = harness({ proofing });
      h.store.toggleHeart(p(1));
      expect(h.store.getSnapshot().favourites.has(p(1))).toBe(false);
    }
  });
});

describe('retouch requests (T7.10, D7.15)', () => {
  const sent = (h: ReturnType<typeof harness>) => (h.calls.at(-1)?.body as { ops: unknown[] }).ops;

  it('a chip is optimistic and rides the same batch as the hearts; the saved state is the one from the page', async () => {
    const h = harness({ me: { ...ME, retouch: { [p(1)]: ['crop'] } } });
    expect(h.store.getSnapshot().retouch.has(retouchKey(p(1), 'crop'))).toBe(true);
    h.store.toggleRetouch(p(1), 'black-white');
    h.store.toggleRetouch(p(1), 'crop');
    h.store.toggleHeart(p(1));
    expect([...h.store.getSnapshot().retouch]).toEqual([retouchKey(p(1), 'black-white')]);
    await h.tick();
    expect(sent(h)).toEqual([
      { op: 'retouch', photo: p(1), kind: 'black-white', on: true },
      { op: 'retouch', photo: p(1), kind: 'crop', on: false },
      { op: 'heart', photo: p(1), on: true },
    ]);
  });

  it('an undo before the flush sends nothing', async () => {
    const h = harness();
    h.store.toggleRetouch(p(2), 'skin');
    h.store.toggleRetouch(p(2), 'skin');
    expect(h.store.getSnapshot().pending).toBe(0);
  });

  it('a refused chip (locked) rolls back with its message; a 400 rolls every chip back', async () => {
    const refused = Response.json({ data: { applied: 0, refused: [{ i: 0, reason: 'locked' }], counts: { favourites: 1, rejected: 0 } } });
    const h = harness({ answers: [refused, Response.json({ error: 'x', errorCode: 'INVALID_PARAMS' }, { status: 400 })] });
    h.store.toggleRetouch(p(1), 'brighter');
    await h.tick();
    expect(h.store.getSnapshot().retouch.size).toBe(0);
    expect(h.store.getSnapshot().message).toBe(REFUSAL_MESSAGES.locked);
    h.store.toggleRetouch(p(1), 'brighter');
    await h.tick();
    expect(h.store.getSnapshot().retouch.size).toBe(0);
  });

  it('not identified: the chip waits for the dialog and is applied once they answer', async () => {
    const h = harness({ me: null, answers: [Response.json({ data: { me: { ...ME, favourites: [] } } })] });
    h.store.toggleRetouch(p(3), 'remove-object');
    expect(h.store.getSnapshot()).toMatchObject({ identify: 'first', pending: 0 });
    expect(await h.store.identify({ name: 'Maria', turnstileToken: 't' })).toEqual({ ok: true });
    expect(h.store.getSnapshot().retouch.has(retouchKey(p(3), 'remove-object'))).toBe(true);
    expect(h.store.getSnapshot().pending).toBe(1);
  });

  it('locked with a submitted selection; not offered when the switch is off or in a preview', () => {
    const locked = harness({ me: { ...ME, selection: { ...ME.selection, submittedAt: '2026-12-02T10:00:00.000Z' } } });
    locked.store.toggleRetouch(p(1), 'crop');
    expect(locked.store.getSnapshot().retouch.size).toBe(0);
    for (const proofing of [{ retouch: false }, { readOnly: true }]) {
      const h = harness({ proofing });
      expect(h.store.retouchShown).toBe(false);
      h.store.toggleRetouch(p(1), 'crop');
      expect(h.store.getSnapshot().pending).toBe(0);
    }
  });

  it('Not you? clears the chips', async () => {
    const h = harness({ me: { ...ME, retouch: { [p(1)]: ['crop'] } } });
    await h.store.forget();
    expect(h.store.getSnapshot().retouch.size).toBe(0);
  });
});

describe('named lists (T7.11, D7.17)', () => {
  const WITH_LISTS: VisitorState = { ...ME, lists: [{ id: 'l1', name: 'Album', shared: false, photos: [p(1)] }] };
  const sent = (h: ReturnType<typeof harness>) => (h.calls.at(-1)?.body as { ops: unknown[] }).ops;
  const listOf = (h: ReturnType<typeof harness>, id: string) => h.store.getSnapshot().lists.find((l) => l.id === id);

  it('the page’s lists; a photo in or out is optimistic and rides the proof batch', async () => {
    const h = harness({ me: WITH_LISTS });
    expect(h.store.getSnapshot().lists).toEqual([{ id: 'l1', name: 'Album', shared: false, photos: [p(1)] }]);
    h.store.toggleInList('l1', p(2));
    h.store.toggleInList('l1', p(1));
    expect(listOf(h, 'l1')!.photos).toEqual([p(2)]);
    await h.tick();
    expect(sent(h)).toEqual([
      { op: 'list', list: 'l1', photo: p(2), on: true },
      { op: 'list', list: 'l1', photo: p(1), on: false },
    ]);
  });

  it('a refused op rolls back; lists stay open after a submit', async () => {
    const refused = Response.json({ data: { applied: 0, refused: [{ i: 0, reason: 'cap' }], counts: { favourites: 1, rejected: 0 } } });
    const h = harness({ me: { ...WITH_LISTS, selection: { ...ME.selection, submittedAt: '2026-12-02T10:00:00.000Z' } }, answers: [refused] });
    h.store.toggleInList('l1', p(2));
    expect(listOf(h, 'l1')!.photos).toEqual([p(1), p(2)]);
    await h.tick();
    expect(listOf(h, 'l1')!.photos).toEqual([p(1)]);
    expect(h.store.getSnapshot().message).toBe(REFUSAL_MESSAGES.cap);
  });

  it('createList POSTs the name and adds the list; a refusal says why', async () => {
    const h = harness({
      answers: [
        Response.json({ data: { id: 'l2', name: 'Grandma', shared: false, photos: [] } }, { status: 201 }),
        Response.json({ error: 'x', errorCode: 'LIST_LIMIT', details: { field: 'name', message: 'You can have up to 10 lists.' } }, { status: 409 }),
      ],
    });
    expect(await h.store.createList('Grandma')).toEqual({ ok: true, id: 'l2' });
    expect(h.calls[0]).toMatchObject({ url: '/api/g/s-1/lists', init: { method: 'POST' }, body: { name: 'Grandma' } });
    expect(h.store.getSnapshot().lists).toEqual([{ id: 'l2', name: 'Grandma', shared: false, photos: [] }]);
    expect(await h.store.createList('One more')).toEqual({ ok: false, field: 'name', message: 'You can have up to 10 lists.' });
  });

  it('someone not yet identified is asked first; nothing is sent', async () => {
    const h = harness({ me: null });
    expect((await h.store.createList('Album')).ok).toBe(false);
    expect(h.store.getSnapshot().identify).toBe('first');
    expect(h.calls).toEqual([]);
  });

  it('renameList PATCHes; deleteList DELETEs and drops the list’s queued changes', async () => {
    const h = harness({
      me: WITH_LISTS,
      answers: [Response.json({ data: { id: 'l1', name: 'Wedding album' } }), Response.json({ data: { id: 'l1' } })],
    });
    expect(await h.store.renameList('l1', 'Wedding album')).toEqual({ ok: true, id: 'l1' });
    expect(listOf(h, 'l1')!.name).toBe('Wedding album');
    h.store.toggleInList('l1', p(3));
    expect(h.store.getSnapshot().pending).toBe(1);
    expect(await h.store.deleteList('l1')).toEqual({ ok: true, id: 'l1' });
    expect(h.calls.map((c) => [c.url, c.init.method])).toEqual([
      ['/api/g/s-1/lists/l1', 'PATCH'],
      ['/api/g/s-1/lists/l1', 'DELETE'],
    ]);
    expect(h.store.getSnapshot()).toMatchObject({ lists: [], pending: 0 });
  });

  it('not offered in a preview; Not you? clears them', async () => {
    const preview = harness({ me: WITH_LISTS, proofing: { readOnly: true } });
    expect(preview.store.listsShown).toBe(false);
    preview.store.toggleInList('l1', p(2));
    expect(preview.store.getSnapshot().pending).toBe(0);
    const h = harness({ me: WITH_LISTS });
    await h.store.forget();
    expect(h.store.getSnapshot().lists).toEqual([]);
  });
});
