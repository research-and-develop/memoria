import { partLimit, zipMode, type ZipDevice } from '@/lib/downloads/parts';
import type { DownloadError, QueueDeps, Resume } from '@/lib/downloads/urlQueue';
import { runZip, type ZipProgress, type ZipTarget } from '@/lib/downloads/zip';
import { archiveName } from '@/lib/downloads/zipNames';

import type { ZipBase, ZipRunner } from './store';

/**
 * The ZIP panel's runner for the `DownloadStore` (plan p09 D9.8, T9.4): `prepare` picks where the ZIP
 * goes, in the click; `run` builds it with `runZip`. Browser APIs are injected (tests).
 *
 * - **Stream** (a desktop with `showSaveFilePicker`): `prepare` opens the picker at once, in the click,
 *   named `<Gallery> - <Set>.zip` (`… - Part N.zip` for a *Retry*, which writes a new file from the
 *   photo that failed: the first file is a valid ZIP up to it).
 * - **Parts** (everything else): `prepare` resolves null; `run` saves each part as it is done.
 * - **Resume** is `{ from, nextPart }`: where the listing continues and the next archive's number.
 */
export type ZipResume = { from: Resume; nextPart: number };

export type SavePicker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<{
  createWritable(): Promise<WritableStream<Uint8Array>>;
}>;

export type ZipRunnerEnv = {
  deps: QueueDeps;
  device: () => ZipDevice;
  /** `window.showSaveFilePicker`, bound; null where the browser has none. */
  picker: SavePicker | null;
  /** Save one part (an object URL and `<a download>`). */
  save: (blob: Blob, name: string) => void;
};

/** A `resume` the store hands back, checked: it is opaque to the store and may be anything. */
export function readResume(value: unknown): ZipResume | null {
  if (typeof value !== 'object' || value === null) return null;
  const { from, nextPart } = value as Partial<ZipResume>;
  if (!from || typeof from !== 'object' || !Number.isInteger(nextPart) || (nextPart as number) < 1) return null;
  const { cursor, chunk, skip } = from;
  if ((cursor !== null && typeof cursor !== 'string') || !Number.isInteger(chunk) || !Number.isInteger(skip)) return null;
  return { from: { cursor, chunk, skip }, nextPart: nextPart as number };
}

/** The archive's second part: the set a *Download set* names, `Favourites` (T9.6); null for *Download all*. */
function setTitleOf(job: Pick<ZipBase, 'scope' | 'sets'>): string | null {
  const scope = job.scope;
  if (scope.kind === 'favourites') return 'Favourites';
  if (scope.kind === 'set') return job.sets.find((s) => s.id === scope.setId)?.name ?? 'Photos';
  return null;
}

/** What the panel says when a ZIP stops (the dialogs' refusals are the store's). */
export function failureMessage(error: DownloadError): string {
  switch (error.reason) {
    case 'network':
      return 'The connection dropped. Retry continues where it stopped.';
    case 'file':
      return 'A photo could not be downloaded. Retry continues from it.';
    case 'rate-limited': {
      const minutes = Math.max(1, Math.ceil((error.extra.retryAfterSeconds ?? 60) / 60));
      return `Too many downloads for now. Try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`;
    }
    case 'not-allowed':
      return 'Downloads are closed for this gallery.';
    default:
      return error.message || 'The download stopped. Try again.';
  }
}

const ZIP_TYPES = [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }];
const isWritable = (v: unknown): v is WritableStream<Uint8Array> => typeof v === 'object' && v !== null && typeof (v as WritableStream).getWriter === 'function';

export function createZipRunner(env: ZipRunnerEnv): ZipRunner {
  return {
    prepare(job) {
      const device = env.device();
      if (zipMode(device) !== 'stream' || !env.picker) return Promise.resolve(null);
      const resume = readResume(job.resume);
      const suggestedName = archiveName({ galleryTitle: job.galleryTitle, setTitle: setTitleOf(job), part: resume ? resume.nextPart : null });
      // Called now, in the click: the picker needs its user activation.
      return env.picker({ suggestedName, types: ZIP_TYPES }).then((handle) => handle.createWritable());
    },

    async run(job) {
      const resume = readResume(job.resume);
      const target: ZipTarget = isWritable(job.prepared)
        ? { mode: 'stream', writable: job.prepared }
        : { mode: 'parts', limit: partLimit(env.device()), save: async (blob, name) => env.save(blob, name) };
      const outcome = await runZip({
        deps: env.deps,
        input: { slug: job.slug, action: job.action, size: job.size, scope: job.scope, signal: job.signal },
        galleryTitle: job.galleryTitle,
        setTitle: setTitleOf(job),
        // Set folders for Download all, unless the gallery has one set.
        folders: job.scope.kind === 'all' && job.sets.length > 1 ? new Map(job.sets.map((s) => [s.id, s.name])) : null,
        target,
        from: resume?.from,
        firstPart: resume?.nextPart,
        onProgress: (progress: ZipProgress) => job.onProgress(progress),
      });
      if (outcome.ok) return { ok: true };
      const next: ZipResume = { from: outcome.resume, nextPart: outcome.nextPart };
      return { ok: false, reason: outcome.error.reason, message: failureMessage(outcome.error), resume: next };
    },
  };
}

/** The browser's environment for the runner. */
export function browserZipEnv(deps: QueueDeps, save: (blob: Blob, name: string) => void): ZipRunnerEnv {
  const w = window as Window & { showSaveFilePicker?: SavePicker };
  return {
    deps,
    picker: typeof w.showSaveFilePicker === 'function' ? w.showSaveFilePicker.bind(w) : null,
    device: () => ({
      savePicker: typeof w.showSaveFilePicker === 'function',
      maxTouchPoints: navigator.maxTouchPoints ?? 0,
      shortSide: Math.min(window.screen.width, window.screen.height),
    }),
    save,
  };
}
