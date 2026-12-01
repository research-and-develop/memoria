import type { DownloadStoreDeps } from './store';

/**
 * The browser's side of saving (plan p09 D9.9). Desktop: the fetched `Blob` through an object URL and
 * an `<a download>` with the server's name (same-origin `blob:`, so the name holds). A phone that can
 * share image files: the share sheet (iOS's way into the camera roll), from the second tap.
 */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Long enough for the browser to start the save; the blob is freed after.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** A touch device that can share image files (D9.9), else null. */
export function browserSharer(): ((file: File) => Promise<void>) | null {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function' || navigator.maxTouchPoints === 0) return null;
  const probe = new File([new Uint8Array(1)], 'photo.jpg', { type: 'image/jpeg' });
  if (!navigator.canShare({ files: [probe] })) return null;
  return (file) => navigator.share({ files: [file] });
}

export function browserDownloadDeps(): DownloadStoreDeps {
  return {
    fetch: (input, init) => fetch(input, init),
    sleep: (ms, signal) =>
      new Promise((resolve, reject) => {
        const timer = window.setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => {
          window.clearTimeout(timer);
          reject(new DOMException('The download was cancelled.', 'AbortError'));
        });
      }),
    reload: () => window.location.reload(),
    uuid: () => crypto.randomUUID(),
    save: saveBlob,
    sharer: browserSharer,
  };
}
