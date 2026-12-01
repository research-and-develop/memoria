import { makeZip } from 'client-zip';
import { entryOverhead, plannedBytes, startsNewPart } from './parts';
import { DownloadError, fetchFiles, listFiles, START, type Listed, type QueueDeps, type QueueInput, type Resume } from './urlQueue';
import { archiveName, ZipNamer } from './zipNames';

/**
 * A browser ZIP (plan p09 D9.8): the files of one download action, listed by `urlQueue`, fetched at
 * most 3 at a time and written by `client-zip` (STORE: photos do not compress; ZIP64 built in).
 *
 * - **stream**: into one `WritableStream` the caller opened with `showSaveFilePicker` (it needs the
 *   click's user activation, so it is opened before this runs). Memory stays flat at any size.
 * - **parts**: one `Blob` per part of ≤ `limit` bytes (planned from the URL answer's sizes before any
 *   fetch), handed to `save` as `… - Part N.zip`; the next part starts once that one is saved.
 *
 * A failure (a photo that would not come after its retries, a refused page) ends the archive being
 * written cleanly, with the files it already has, and the outcome says where *Retry* continues: that
 * photo, in a new archive numbered after it. An archive with no file is dropped, not saved. *Cancel*
 * (the input's signal) throws an `AbortError`; a streamed file is aborted (Chrome discards it), saved
 * parts stay.
 */

export type ZipTarget =
  | { mode: 'stream'; writable: WritableStream<Uint8Array> }
  | { mode: 'parts'; limit: number; save: (blob: Blob, name: string) => Promise<void> };

export type ZipProgress = { files: number; bytes: number; part: number; partsSaved: number };

export type ZipJob = {
  deps: QueueDeps;
  input: QueueInput;
  galleryTitle: string;
  /** The set's title for Download set; null for Download all. */
  setTitle: string | null;
  /** Download all: the view's sets in order (id → title), one folder each. Null: no folders. */
  folders: ReadonlyMap<string, string> | null;
  target: ZipTarget;
  /** A *Retry*: where to continue and the number of the next archive. */
  from?: Resume;
  firstPart?: number;
  onProgress?: (progress: ZipProgress) => void;
};

export type ZipOutcome =
  | { ok: true; files: number; partsSaved: number }
  | { ok: false; error: DownloadError; files: number; partsSaved: number; resume: Resume; nextPart: number };

type Planned = Listed & { path: string; part: number };

const encoder = new TextEncoder();
const abortError = () => new DOMException('The download was cancelled.', 'AbortError');

/** Names every listed file (set folders for Download all) and plans its part, in listing order. */
async function* plan(listed: AsyncIterable<Listed>, job: ZipJob, firstPart: number): AsyncGenerator<Planned> {
  const namer = new ZipNamer();
  // Folders in the view's order, whatever file comes first, so a Retry names them the same.
  if (job.folders) for (const [id, title] of job.folders) namer.folder(id, title);
  const limit = job.target.mode === 'parts' ? job.target.limit : Infinity;
  let part = firstPart;
  let used = 0;
  let count = 0;
  for await (const item of listed) {
    const { setId, name } = item.file;
    const folder = job.folders ? namer.folder(setId ?? '', (setId && job.folders.get(setId)) || 'Photos') : null;
    const path = namer.entry(folder, name);
    const size = plannedBytes(item.file.bytes) + entryOverhead(encoder.encode(path).length);
    if (startsNewPart(used, count, size, limit)) {
      part++;
      used = 0;
      count = 0;
    }
    used += size;
    count++;
    yield { ...item, path, part };
  }
}

export async function runZip(job: ZipJob): Promise<ZipOutcome> {
  const { deps, input, target } = job;
  const signal = input.signal;
  const firstPart = job.firstPart ?? 1;
  const fetched = fetchFiles(deps, input, plan(listFiles(deps, input, job.from ?? START), job, firstPart))[Symbol.asyncIterator]();

  let part = firstPart;
  let files = 0;
  let bytes = 0;
  let partsSaved = 0;
  let inPart = 0;
  let resume: Resume = job.from ?? START;
  let failure: DownloadError | null = null;
  let held: Awaited<ReturnType<typeof fetched.next>>['value'] | null = null;
  let more = false;
  const report = () => job.onProgress?.({ files, bytes, part, partsSaved });

  /** The entries of archive `number`: stops at the first file of the next part, the end, or a failure. */
  async function* entries(number: number) {
    for (;;) {
      let item = held;
      held = null;
      if (!item) {
        let next;
        try {
          next = await fetched.next();
        } catch (e) {
          if (e instanceof DownloadError) {
            failure = e;
            if (e.extra.at) resume = e.extra.at;
            return;
          }
          throw e;
        }
        if (next.done) return;
        item = next.value;
      }
      if (item.part !== number) {
        held = item;
        more = true;
        return;
      }
      yield { name: item.path, input: item.blob, lastModified: item.lastModified };
      // client-zip asks for the next entry once this one is written.
      files++;
      inPart++;
      bytes += item.blob.size;
      resume = item.after;
      report();
    }
  }

  const outcome = (): ZipOutcome =>
    failure
      ? { ok: false, error: failure, files, partsSaved, resume, nextPart: inPart > 0 ? part + 1 : part }
      : { ok: true, files, partsSaved };

  try {
    report();
    if (target.mode === 'stream') {
      await makeZip(entries(part)).pipeTo(target.writable, { signal, preventClose: true });
      if (signal?.aborted) throw abortError();
      if (inPart > 0) await target.writable.close();
      else await target.writable.abort();
      if (inPart > 0) partsSaved = 1;
      return outcome();
    }
    for (;;) {
      inPart = 0;
      more = false;
      const blob = await new Response(makeZip(entries(part))).blob();
      if (signal?.aborted) throw abortError();
      if (inPart > 0) {
        const numbered = more || failure !== null || part !== 1;
        await target.save(blob, archiveName({ galleryTitle: job.galleryTitle, setTitle: job.setTitle, part: numbered ? part : null }));
        partsSaved++;
        report();
      }
      if (failure || !more) return outcome();
      part++;
    }
  } catch (e) {
    if (signal?.aborted) throw abortError();
    throw e;
  } finally {
    await fetched.return?.(undefined);
  }
}
