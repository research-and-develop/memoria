import { describe, expect, it } from 'vitest';

import type { ProcessedPhoto, ProcessOptions, ProcessResult } from './process';
import type { RegisteredRevision, RevisionCompleteResult, RevisionFailure, RevisionStatus } from './revisions';
import type { SignedUpload } from './upload';
import { createUploader, type CompleteResult, type RegisteredPhoto, type UploaderDeps, type UploadSnapshot } from './uploader';

/** The uploader's replace mode (plan p05 M5, T5.12): a fake server for `…/revisions` beside `…/uploads`. */
const OPTIONS: ProcessOptions = { display: { longEdge: 1600, quality: 75 }, thumb: { longEdge: 800, quality: 70 }, watermark: null, watermarkUrl: null };
const blob = (n: number, type: string) => new Blob([new Uint8Array(n)], { type });
const sha = (name: string) => Array.from(name.padEnd(32, '_'), (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').slice(0, 64);

function photo(name: string): ProcessedPhoto {
  return {
    original: blob(100, 'image/png'),
    originalType: 'image/png',
    sha256: sha(name),
    width: 5000,
    height: 3333,
    takenAt: null,
    meta: { camera: 'Lightroom' },
    color: '#808080',
    ext: 'jpg',
    derivativeType: 'image/jpeg',
    display: { blob: blob(20, 'image/jpeg'), width: 2048, height: 1365 },
    thumb: { blob: blob(10, 'image/jpeg'), width: 800, height: 533 },
  };
}

function harness(opts: { status?: Record<string, RevisionStatus>; completeFails?: Record<string, RevisionFailure['reason'][]> } = {}) {
  const log: string[] = [];
  const bodies: unknown[] = [];
  const stored = new Set<string>();
  const completeFails = Object.fromEntries(Object.entries(opts.completeFails ?? {}).map(([k, v]) => [k, [...v]]));
  const deps: UploaderDeps = {
    probe: async () => ({ ok: true, type: 'image/png', width: 5000, height: 3333, megapixels: 17 }),
    process: async (f): Promise<ProcessResult> => {
      log.push(`process ${f.name}`);
      return { ok: true, photo: photo(f.name) };
    },
    hash: async (f) => {
      log.push(`hash ${f.name}`);
      return sha(f.name);
    },
    post: async <T,>(url: string, body: unknown): Promise<T> => {
      bodies.push(body);
      if (url.endsWith('/uploads/check')) {
        log.push('check');
        return { ready: [], uploading: [] } as T;
      }
      if (url.endsWith('/revisions')) {
        const { kind, photos } = body as { kind: string; photos: { photoId: string; baseRev: string }[] };
        log.push(`revisions ${kind} [${photos.map((p) => `${p.photoId}@${p.baseRev}`).join(',')}]`);
        return photos.map((p): RegisteredRevision => {
          const status = opts.status?.[p.photoId] ?? 'new';
          if (status !== 'new' && status !== 'resume') return { photoId: p.photoId, status };
          const put = (part: string): SignedUpload => ({ url: `put://${p.photoId}/${part}`, method: 'PUT', headers: {} });
          return { photoId: p.photoId, status, rev: 'newrev22', uploads: { original: put('original'), thumb: put('thumb'), display: put('display') } };
        }) as T;
      }
      if (url.endsWith('/revisions/complete')) {
        const { photos } = body as { photos: { photoId: string; rev: string }[] };
        log.push(`revisions/complete [${photos.map((p) => `${p.photoId}@${p.rev}`).join(',')}]`);
        const result: RevisionCompleteResult = { done: [], failed: [] };
        for (const { photoId } of photos) {
          const forced = completeFails[photoId]?.shift();
          if (forced) result.failed.push({ id: photoId, reason: forced });
          else if (['thumb', 'display'].every((part) => stored.has(`${photoId}/${part}`))) result.done.push(photoId);
          else result.failed.push({ id: photoId, reason: 'UPLOAD_MISSING' });
        }
        return result as T;
      }
      if (url.endsWith('/uploads')) {
        const { photos } = body as { photos: { filename: string; sha256: string }[] };
        log.push(`uploads [${photos.map((p) => p.filename).join(',')}]`);
        return photos.map((p): RegisteredPhoto => {
          const put = (part: string): SignedUpload => ({ url: `put://new-${p.filename}/${part}`, method: 'PUT', headers: {} });
          return { sha256: p.sha256, status: 'new', photoId: `new-${p.filename}`, uploads: { original: put('original'), thumb: put('thumb'), display: put('display') } };
        }) as T;
      }
      const { photoIds } = body as { photoIds: string[] };
      log.push(`uploads/complete [${photoIds.join(',')}]`);
      return { ready: photoIds, failed: [] } satisfies CompleteResult as T;
    },
    put: async (_b, upload, { onProgress }) => {
      const key = upload.url.slice('put://'.length);
      log.push(`put ${key}`);
      onProgress(1);
      stored.add(key);
    },
    now: () => 1_000,
  };
  return { deps, log, bodies };
}

const replaceTarget = (photoId: string) => ({ galleryId: 'g-1', setId: 's-2', options: OPTIONS, check: true, revision: { kind: 'replace' as const, photoId, baseRev: 'abcd2345' } });
const edit = (name: string) => [{ file: new File([name], name), set: null }];
const statuses = (s: UploadSnapshot) => Object.fromEntries(Object.entries(s.counts).filter(([, n]) => n > 0));

describe('createUploader: replace with an edited version', () => {
  it('no hash check; process, register the revision, three PUTs, complete with its rev; replacing; the photo’s set refreshes', async () => {
    const { deps, log, bodies } = harness();
    const uploader = createUploader(deps);
    const ready: [string, string[]][] = [];
    uploader.onReady((setId, ids) => ready.push([setId, ids]));
    uploader.add(edit('IMG_1-edit.png'), replaceTarget('p1'));
    await uploader.whenIdle();
    expect(log).toEqual(['process IMG_1-edit.png', 'revisions replace [p1@abcd2345]', 'put p1/original', 'put p1/thumb', 'put p1/display', 'revisions/complete [p1@newrev22]']);
    expect(bodies[0]).toMatchObject({ kind: 'replace', photos: [{ photoId: 'p1', baseRev: 'abcd2345', contentType: 'image/png', derivativeExt: 'jpg', bytes: { original: 100, thumb: 10, display: 20 } }] });
    expect((bodies[0] as { photos: Record<string, unknown>[] }).photos[0]).not.toHaveProperty('filename');
    const snap = uploader.getSnapshot();
    expect(statuses(snap)).toEqual({ done: 1 });
    expect(snap.files[0]).toMatchObject({ revision: 'replace' });
    expect(ready).toEqual([['s-2', ['p1']]]);
  });

  it('a reprocess (T5.13b): derivatives only — no original in the request, two PUTs', async () => {
    const { deps, log, bodies } = harness();
    const uploader = createUploader(deps);
    uploader.add(edit('IMG_7.jpg'), { ...replaceTarget('p7'), revision: { kind: 'reprocess', photoId: 'p7', baseRev: 'abcd2345' } });
    await uploader.whenIdle();
    expect(log).toEqual(['process IMG_7.jpg', 'revisions reprocess [p7@abcd2345]', 'put p7/thumb', 'put p7/display', 'revisions/complete [p7@newrev22]']);
    const entry = (bodies[0] as { photos: Record<string, unknown>[] }).photos[0]!;
    expect(entry).toEqual({ photoId: 'p7', baseRev: 'abcd2345', bytes: { thumb: 10, display: 20 }, displayWidth: 2048, displayHeight: 1365, derivativeExt: 'jpg', color: '#808080' });
    expect(uploader.getSnapshot().files[0]).toMatchObject({ status: 'done', revision: 'reprocess', total: 30 });
  });

  it('register answers: unchanged and duplicate end as duplicates; stale and gone fail with a sentence', async () => {
    const { deps } = harness({ status: { p1: 'unchanged', p2: 'duplicate', p3: 'stale', p4: 'gone' } });
    const uploader = createUploader(deps);
    for (const id of ['p1', 'p2', 'p3', 'p4']) uploader.add(edit(`${id}.png`), replaceTarget(id));
    await uploader.whenIdle();
    const files = uploader.getSnapshot().files;
    expect(files.map((f) => f.status)).toEqual(['duplicate', 'duplicate', 'failed', 'failed']);
    expect(files[2]!.error).toMatch(/changed meanwhile/);
    expect(files[3]!.error).toMatch(/removed meanwhile/);
  });

  it('complete answers: a missing object is re-PUT once; STALE fails; DUPLICATE ends as a duplicate', async () => {
    const { deps, log } = harness({ completeFails: { p1: ['UPLOAD_MISSING'], p2: ['STALE'], p3: ['DUPLICATE'] } });
    const uploader = createUploader(deps);
    for (const id of ['p1', 'p2', 'p3']) uploader.add(edit(`${id}.png`), replaceTarget(id));
    await uploader.whenIdle();
    expect(uploader.getSnapshot().files.map((f) => f.status)).toEqual(['done', 'failed', 'duplicate']);
    expect(log.filter((l) => l === 'put p1/original')).toHaveLength(2);
  });

  it('an upload and a replace in one go: separate register and complete requests', async () => {
    const { deps, log } = harness();
    const uploader = createUploader(deps);
    uploader.add(edit('fresh.jpg'), { galleryId: 'g-1', setId: 's-2', options: OPTIONS });
    uploader.add(edit('IMG_1-edit.png'), replaceTarget('p1'));
    await uploader.whenIdle();
    expect(log.filter((l) => /^(uploads|revisions)/.test(l))).toEqual(
      expect.arrayContaining(['uploads [fresh.jpg]', 'revisions replace [p1@abcd2345]', 'uploads/complete [new-fresh.jpg]', 'revisions/complete [p1@newrev22]']),
    );
    expect(statuses(uploader.getSnapshot())).toEqual({ done: 2 });
  });
});
