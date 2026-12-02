import { REGISTER_BATCH } from '@/lib/galleries/parseUploadInput';

import type { ProcessOptions } from './process';
import type { Uploader } from './uploader';

/**
 * Reprocess from the originals (plan p05 M5, T5.13b, D5.30), feeding the gallery's uploader: it asks
 * `…/revisions/sources` for 10 presigned GETs at a time, only when the uploader has room (fewer than a
 * register batch queued or being processed), fetches each original, and adds it as a `reprocess`
 * revision of its photo. The uploader then processes it with the gallery's current profile, PUTs the two
 * new derivatives and swaps them in. A source that fails to load (its URL expired) is asked for once
 * more; a photo no longer ready is skipped. Framework-free: the network comes in as `deps`.
 */

export const SOURCES_BATCH = 10;

export type RevisionSource = { photoId: string; baseRev: string; setId: string; filename: string; contentType: string; url: string };

export type FeederDeps = {
  post: <T>(url: string, body: unknown, signal: AbortSignal) => Promise<T>;
  /** GET a presigned original; rejects on any failure. */
  fetchBlob: (url: string, signal: AbortSignal) => Promise<Blob>;
  uploader: Pick<Uploader, 'add' | 'getSnapshot' | 'subscribe'>;
};

export type FeederSnapshot = { running: boolean; left: number; skipped: number; error: string | null };

export type ReprocessFeeder = {
  /** Reprocess these photos with `options` (the gallery's current profile). A second start while running adds to it. */
  start(photoIds: readonly string[], options: ProcessOptions): void;
  /** Stops fetching more (what the uploader holds is cancelled with it). */
  cancel(): void;
  subscribe(listener: () => void): () => void;
  getSnapshot(): FeederSnapshot;
};

const IDLE: FeederSnapshot = { running: false, left: 0, skipped: 0, error: null };

export function createReprocessFeeder(galleryId: string, deps: FeederDeps): ReprocessFeeder {
  const queue: string[] = [];
  const listeners = new Set<() => void>();
  let snapshot: FeederSnapshot = IDLE;
  let running = false;
  let skipped = 0;
  let error: string | null = null;
  let controller = new AbortController();
  let options: ProcessOptions | null = null;

  const emit = () => {
    snapshot = { running, left: queue.length, skipped, error };
    for (const listener of listeners) listener();
  };

  /** Resolves when the uploader holds fewer than a register batch before registering. */
  function room(signal: AbortSignal): Promise<void> {
    const free = () => {
      const c = deps.uploader.getSnapshot().counts;
      return c.queued + c.processing + c.waiting < REGISTER_BATCH;
    };
    if (free()) return Promise.resolve();
    return new Promise((resolve) => {
      const off = deps.uploader.subscribe(() => {
        if (free() || signal.aborted) {
          off();
          resolve();
        }
      });
      signal.addEventListener('abort', () => {
        off();
        resolve();
      });
    });
  }

  const sourcesOf = (photoIds: string[], signal: AbortSignal) =>
    deps.post<RevisionSource[]>(`/api/admin/galleries/${galleryId}/revisions/sources`, { photoIds }, signal);

  async function load(source: RevisionSource, signal: AbortSignal): Promise<{ source: RevisionSource; blob: Blob } | null> {
    try {
      return { source, blob: await deps.fetchBlob(source.url, signal) };
    } catch (e) {
      if (signal.aborted) throw e;
      // Expired or refused: a fresh URL, once.
      const [again] = await sourcesOf([source.photoId], signal);
      if (!again) return null;
      return { source: again, blob: await deps.fetchBlob(again.url, signal) };
    }
  }

  async function run() {
    running = true;
    error = null;
    emit();
    const signal = controller.signal;
    try {
      while (queue.length > 0 && !signal.aborted) {
        await room(signal);
        if (signal.aborted) break;
        const batch = queue.splice(0, SOURCES_BATCH);
        emit();
        const sources = await sourcesOf(batch, signal);
        skipped += batch.length - sources.length;
        for (const source of sources) {
          const loaded = await load(source, signal);
          if (!loaded) {
            skipped++;
            continue;
          }
          const { source: s, blob } = loaded;
          deps.uploader.add([{ file: new File([blob], s.filename, { type: s.contentType }), set: null }], {
            galleryId,
            setId: s.setId,
            options: options!,
            revision: { kind: 'reprocess', photoId: s.photoId, baseRev: s.baseRev },
          });
        }
        emit();
      }
    } catch (e) {
      if (!signal.aborted) error = (e as { message?: string })?.message ?? 'The originals could not be loaded. Try again.';
      queue.length = 0;
    } finally {
      running = false;
      emit();
    }
  }

  return {
    start(photoIds, next) {
      options = next;
      skipped = running ? skipped : 0;
      for (const id of photoIds) if (!queue.includes(id)) queue.push(id);
      if (!running) void run();
      else emit();
    },
    cancel() {
      controller.abort();
      controller = new AbortController();
      queue.length = 0;
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
  };
}
