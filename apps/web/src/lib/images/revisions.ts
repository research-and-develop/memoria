import type { ProcessedPhoto } from './process';
import type { SignedUpload } from './upload';

/**
 * The browser side of a replace or reprocess (plan p05 M5, T5.12, T5.13b): what the uploader sends to
 * `POST …/revisions` and `…/revisions/complete`, and what they answer. Pure; the queue is `uploader.ts`.
 */

/**
 * A file that becomes a new revision of one photo: an edit that replaces it, or its own original fetched
 * back to reprocess it; and the rev it was made from (the swap requires it).
 */
export type RevisionTarget = { kind: 'replace' | 'reprocess'; photoId: string; baseRev: string };

export type RevisionStatus = 'new' | 'resume' | 'unchanged' | 'duplicate' | 'stale' | 'gone';
export type RegisteredRevision = {
  photoId: string;
  status: RevisionStatus;
  rev?: string;
  uploads?: { original?: SignedUpload; thumb: SignedUpload; display: SignedUpload };
};
export type RevisionFailure = { id: string; reason: 'UPLOAD_MISSING' | 'UPLOAD_MISMATCH' | 'STALE' | 'DUPLICATE' | 'NOT_FOUND' };
export type RevisionCompleteResult = { done: string[]; failed: RevisionFailure[] };

export const revisionsUrl = (galleryId: string) => `/api/admin/galleries/${galleryId}/revisions`;
export const revisionsCompleteUrl = (galleryId: string) => `/api/admin/galleries/${galleryId}/revisions/complete`;

/** One photo of a replace request: the target and what the processed edit declares (no filename: the photo keeps its own). */
export function replaceEntry(target: RevisionTarget, photo: ProcessedPhoto) {
  return {
    photoId: target.photoId,
    baseRev: target.baseRev,
    contentType: photo.originalType,
    sha256: photo.sha256,
    bytes: { original: photo.original.size, thumb: photo.thumb.blob.size, display: photo.display.blob.size },
    width: photo.width,
    height: photo.height,
    displayWidth: photo.display.width,
    displayHeight: photo.display.height,
    derivativeExt: photo.ext,
    color: photo.color,
    meta: photo.meta,
  };
}

/** One photo of a reprocess request: only the new derivatives (the original stays). */
export function reprocessEntry(target: RevisionTarget, photo: ProcessedPhoto) {
  return {
    photoId: target.photoId,
    baseRev: target.baseRev,
    bytes: { thumb: photo.thumb.blob.size, display: photo.display.blob.size },
    displayWidth: photo.display.width,
    displayHeight: photo.display.height,
    derivativeExt: photo.ext,
    color: photo.color,
  };
}

export const revisionEntry = (target: RevisionTarget, photo: ProcessedPhoto) => (target.kind === 'replace' ? replaceEntry(target, photo) : reprocessEntry(target, photo));

/** What happens to a file after its register answer. */
export function afterRegister(answer: RegisteredRevision | undefined): 'put' | 'duplicate' | 'stale' | 'gone' | 'failed' {
  if (!answer) return 'failed';
  if ((answer.status === 'new' || answer.status === 'resume') && answer.uploads && answer.rev) return 'put';
  if (answer.status === 'unchanged' || answer.status === 'duplicate') return 'duplicate';
  if (answer.status === 'stale') return 'stale';
  return answer.status === 'gone' ? 'gone' : 'failed';
}
