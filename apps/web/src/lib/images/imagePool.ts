import { createPool, type Pool, type WorkerLike } from './pool';
import type { ProcessOptions, ProcessResult } from './process';

/**
 * The upload pipeline's worker pool (plan p05 D5.5): `min(4, max(1, hardwareConcurrency − 1))`
 * module workers running `process.worker.ts`, at most 80 decoded megapixels in flight (dimensions
 * from `probeFile`, read before decoding; `navigator.deviceMemory` does not exist in Safari or
 * Firefox). It also hashes files before processing (T5.13), off the page thread: a hash holds the
 * whole file in memory, so it weighs its bytes as megapixels of 4 bytes. Browser only.
 */

export const MAX_MEGAPIXELS_IN_FLIGHT = 80;

export type ImageJob = { kind: 'process'; file: File | Blob; options: ProcessOptions } | { kind: 'hash'; file: File | Blob };
export type HashResult = { sha256: string };

export type ImagePool = {
  process(file: File | Blob, options: ProcessOptions, run: { megapixels: number; signal?: AbortSignal }): Promise<ProcessResult>;
  /** The file's SHA-256 (hex), read and digested in a worker. */
  hash(file: File | Blob, run: { signal?: AbortSignal }): Promise<string>;
  destroy(): void;
};

export function poolSize(hardwareConcurrency: number | undefined): number {
  return Math.min(4, Math.max(1, (hardwareConcurrency || 2) - 1));
}

/** A hash job's weight: the file's bytes held in memory, as megapixels of RGBA. */
export const hashWeight = (bytes: number): number => bytes / 4_000_000;

export function createImagePool({ size = poolSize(globalThis.navigator?.hardwareConcurrency) }: { size?: number } = {}): ImagePool {
  const pool: Pool<ImageJob, ProcessResult | HashResult> = createPool(
    () => new Worker(new URL('./process.worker.ts', import.meta.url), { type: 'module', name: 'image-process' }) as unknown as WorkerLike,
    { size, maxWeight: MAX_MEGAPIXELS_IN_FLIGHT },
  );
  return {
    process: (file, options, { megapixels, signal }) => pool.run({ kind: 'process', file, options }, { weight: megapixels, signal }) as Promise<ProcessResult>,
    hash: async (file, { signal }) => ((await pool.run({ kind: 'hash', file }, { weight: hashWeight(file.size), signal })) as HashResult).sha256,
    destroy: () => pool.destroy(),
  };
}
