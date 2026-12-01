'use client';

import { Button } from '@repo/ui/button';
import { Text } from '@repo/ui/typography';

import { useDownloadStore, useDownloads } from './context';

/**
 * What a single download says (plan p09 T9.3): a message (refused, failed) with *Dismiss*, and on a
 * phone the fetched photo's *Save to Photos* (the second tap, D9.9). Above the phone's bottom bar. The
 * ZIP's progress is the ZIP panel's.
 */
export function DownloadStatus() {
  const store = useDownloadStore();
  const state = useDownloads();
  if (!store || !state) return null;
  const share = state.single?.status === 'share';
  if (!share && !state.message) return null;
  return (
    <div className="fixed inset-x-4 bottom-28 z-30 mx-auto flex max-w-md items-center gap-3 rounded-card border border-line bg-surface px-4 py-3 shadow-control sm:bottom-6" role="status">
      <Text size="body-sm" className="min-w-0 flex-1">
        {share ? 'Your photo is ready.' : state.message}
      </Text>
      {share ? (
        <>
          <Button variant="ghost" size="sm" onClick={() => store.cancelShare()}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={() => void store.sharePhoto()}>
            Save to Photos
          </Button>
        </>
      ) : (
        <Button variant="ghost" size="sm" onClick={() => store.dismissMessage()}>
          Dismiss
        </Button>
      )}
    </div>
  );
}
