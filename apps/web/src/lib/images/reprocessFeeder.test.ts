import { describe, expect, it } from 'vitest';

import type { ProcessOptions } from './process';
import { createReprocessFeeder, type FeederDeps, type RevisionSource } from './reprocessFeeder';
import type { UploadSnapshot } from './uploader';

/** Reprocess from the originals (plan p05 M5, T5.13b): sources 10 at a time, when the uploader has room. */
const OPTIONS: ProcessOptions = { display: { longEdge: 2560, quality: 85 }, thumb: { longEdge: 800, quality: 70 }, watermark: null, watermarkUrl: null };
const COUNTS = { queued: 0, processing: 0, waiting: 0, uploading: 0, completing: 0, done: 0, duplicate: 0, refused: 0, failed: 0, cancelled: 0 };

function harness(opts: { gone?: string[]; failOnce?: string[]; queued?: number } = {}) {
  const log: string[] = [];
  const failOnce = new Set(opts.failOnce ?? []);
  let queued = opts.queued ?? 0;
  const listeners = new Set<() => void>();
  const added: { name: string; photoId: string; baseRev: string; setId: string }[] = [];
  const deps: FeederDeps = {
    post: async <T,>(_url: string, body: unknown): Promise<T> => {
      const { photoIds } = body as { photoIds: string[] };
      log.push(`sources ${photoIds.length}`);
      return photoIds
        .filter((id) => !opts.gone?.includes(id))
        .map((id): RevisionSource => ({ photoId: id, baseRev: `r${id}`, setId: 's1', filename: `${id}.jpg`, contentType: 'image/jpeg', url: `get://${id}` })) as T;
    },
    fetchBlob: async (url) => {
      const id = url.slice('get://'.length);
      if (failOnce.delete(id)) {
        log.push(`fetch ${id} failed`);
        throw new Error('403');
      }
      return new Blob([id], { type: 'image/jpeg' });
    },
    uploader: {
      add: (files, target) => {
        for (const f of files) added.push({ name: f.file.name, photoId: target.revision!.photoId, baseRev: target.revision!.baseRev, setId: target.setId });
        expect(target.revision!.kind).toBe('reprocess');
        expect(target.options).toBe(OPTIONS);
      },
      getSnapshot: () => ({ files: [], counts: { ...COUNTS, queued }, running: queued > 0, bytes: { sent: 0, total: 0 }, startedAt: null }) as UploadSnapshot,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
  const drain = (n: number) => {
    queued = n;
    for (const l of [...listeners]) l();
  };
  return { deps, log, added, drain };
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const idle = (feeder: ReturnType<typeof createReprocessFeeder>) =>
  new Promise<void>((resolve) => {
    if (!feeder.getSnapshot().running) return resolve();
    const off = feeder.subscribe(() => {
      if (!feeder.getSnapshot().running) {
        off();
        resolve();
      }
    });
  });

describe('createReprocessFeeder', () => {
  it('asks for sources 10 at a time and adds each original as a reprocess revision of its photo', async () => {
    const { deps, log, added } = harness();
    const feeder = createReprocessFeeder('g1', deps);
    feeder.start(ids(23), OPTIONS);
    await idle(feeder);
    expect(log).toEqual(['sources 10', 'sources 10', 'sources 3']);
    expect(added).toHaveLength(23);
    expect(added[0]).toEqual({ name: 'p1.jpg', photoId: 'p1', baseRev: 'rp1', setId: 's1' });
    expect(feeder.getSnapshot()).toEqual({ running: false, left: 0, skipped: 0, error: null });
  });

  it('waits while the uploader is full, then goes on', async () => {
    const { deps, log, drain } = harness({ queued: 15 });
    const feeder = createReprocessFeeder('g1', deps);
    feeder.start(ids(3), OPTIONS);
    await Promise.resolve();
    expect(log).toEqual([]);
    expect(feeder.getSnapshot()).toMatchObject({ running: true, left: 3 });
    drain(2);
    await idle(feeder);
    expect(log).toEqual(['sources 3']);
  });

  it('a photo no longer ready is skipped; a failed load asks for a fresh URL once', async () => {
    const { deps, log, added } = harness({ gone: ['p2'], failOnce: ['p3'] });
    const feeder = createReprocessFeeder('g1', deps);
    feeder.start(ids(3), OPTIONS);
    await idle(feeder);
    expect(log).toEqual(['sources 3', 'fetch p3 failed', 'sources 1']);
    expect(added.map((a) => a.photoId)).toEqual(['p1', 'p3']);
    expect(feeder.getSnapshot().skipped).toBe(1);
  });

  it('cancel stops before the next batch', async () => {
    const { deps, log, drain } = harness({ queued: 15 });
    const feeder = createReprocessFeeder('g1', deps);
    feeder.start(ids(30), OPTIONS);
    feeder.cancel();
    drain(0);
    await idle(feeder);
    expect(log).toEqual([]);
    expect(feeder.getSnapshot()).toMatchObject({ running: false, left: 0 });
  });
});
