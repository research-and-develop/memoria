'use client';

import { useEffect, useId } from 'react';

import { Button } from '@repo/ui/button';
import { Progress } from '@repo/ui/progress';
import { Caption, Text } from '@repo/ui/typography';

import { formatBytes } from '@/components/admin/galleries/upload/format';
import type { ZipProgress } from '@/lib/downloads/zip';

import { useDownloadStore, useDownloads } from './context';
import { browserDownloadDeps, saveBlob } from './save';
import type { ZipState } from './store';
import { browserZipEnv, createZipRunner, type ZipRunnerEnv } from './zipRunner';

/** The progress the runner reports (`runZip`'s), read defensively: the store keeps it opaque. */
function progressOf(value: unknown): ZipProgress | null {
  if (typeof value !== 'object' || value === null) return null;
  const p = value as Partial<ZipProgress>;
  return [p.files, p.bytes, p.part, p.partsSaved].every((n) => typeof n === 'number' && Number.isFinite(n)) ? (p as ZipProgress) : null;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** The panel's line for a ZIP's state (plan p09 D9.8, *The client*). Pure. */
export function zipStatusText(zip: Pick<ZipState, 'status' | 'message'>, progress: ZipProgress | null, total: number | null): string {
  const files = progress?.files ?? 0;
  const parts = progress?.partsSaved ?? 0;
  switch (zip.status) {
    case 'queued':
      return 'Waiting for the current download.';
    case 'running': {
      if (!progress) return 'Starting…';
      const done = total ? `${files} of ${total} photos` : plural(files, 'photo', 'photos');
      const size = progress.bytes > 0 ? ` · ${formatBytes(progress.bytes)}` : '';
      return `${done}${size}${parts > 0 ? ` · ${plural(parts, 'part', 'parts')} saved` : ''}`;
    }
    case 'paused':
      return 'Ready to continue.';
    case 'failed':
      return zip.message ?? 'The download stopped. Try again.';
    case 'done':
      return `Downloaded ${plural(files, 'photo', 'photos')}${parts > 1 ? ` in ${parts} parts` : ''}.`;
    case 'cancelled':
      return parts > 0 ? `Cancelled. ${parts === 1 ? 'The part already saved stays' : 'The parts already saved stay'} in your downloads.` : 'Cancelled.';
  }
}

/**
 * The ZIP panel (plan p09 T9.4): registers the ZIP runner on the page's `DownloadStore` (the *Download
 * all* and *Download set* buttons appear with it) and shows the current ZIP: progress, parts saved,
 * *Cancel*, *Continue download* after a dialog, *Retry* after a failure, *Dismiss*. `sets` are the
 * view's (names; photos per set for the progress bar's total). Above the phone's bottom bar; bottom right from `sm`.
 */
export function ZipPanel({ sets, env }: { sets: readonly { id: string; name: string; count: number }[]; env?: ZipRunnerEnv }) {
  const store = useDownloadStore();
  const state = useDownloads();
  const titleId = useId();

  useEffect(() => {
    if (!store) return;
    const deps = browserDownloadDeps();
    return store.registerZipRunner(createZipRunner(env ?? browserZipEnv(deps, saveBlob)));
  }, [store, env]);

  const zip = state?.zip;
  if (!store || !zip) return null;
  const progress = progressOf(zip.progress);
  const scope = zip.scope;
  const set = scope.kind === 'set' ? sets.find((s) => s.id === scope.setId) : undefined;
  const total = scope.kind === 'all' ? sets.reduce((sum, s) => sum + s.count, 0) : (set?.count ?? null);
  // Favourites (T9.6): no total (hidden photos are left out by the server), so the text counts files.
  const name = scope.kind === 'all' ? 'All photos' : scope.kind === 'favourites' ? 'Your favourites' : (set?.name ?? 'A set');
  const running = zip.status === 'running' || zip.status === 'queued';

  return (
    <section
      aria-labelledby={titleId}
      className="fixed inset-x-4 bottom-28 z-30 mx-auto flex max-w-md flex-col gap-2 rounded-card border border-line bg-surface px-4 py-3 shadow-control sm:bottom-6 sm:left-auto sm:right-6 sm:mx-0 sm:w-96"
    >
      <Text as="h2" size="body-sm" weight="semibold" id={titleId} className="min-w-0 truncate">
        {zip.status === 'done' ? 'Download finished' : `Download: ${name}`}
      </Text>
      {zip.status === 'running' && total ? <Progress value={progress?.files ?? 0} max={total} aria-label="Photos downloaded" /> : null}
      <Text as="p" size="body-sm" role="status" aria-live="polite" className="tabular-nums">
        {zipStatusText(zip, progress, total)}
      </Text>
      {state.queued > 0 ? <Caption>{state.queued === 1 ? 'One more download is waiting.' : `${state.queued} more downloads are waiting.`}</Caption> : null}
      <div className="flex flex-wrap justify-end gap-2">
        {running || zip.status === 'paused' ? (
          <Button variant="ghost" size="sm" onClick={() => store.cancelZip()}>
            Cancel
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => store.clearZip()}>
            Dismiss
          </Button>
        )}
        {zip.status === 'paused' ? (
          <Button variant="primary" size="sm" onClick={() => store.continueZip()}>
            Continue download
          </Button>
        ) : null}
        {zip.status === 'failed' ? (
          <Button variant="primary" size="sm" onClick={() => store.retryZip()}>
            Retry
          </Button>
        ) : null}
      </div>
    </section>
  );
}
