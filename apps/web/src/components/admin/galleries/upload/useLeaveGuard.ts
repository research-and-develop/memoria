'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { reprocessFeederFor, uploaderFor } from '@/lib/images/uploaderStore';

/**
 * Ask before leaving while photos are on their way (plan p05 T5.5, M5): an upload, a replace or a
 * reprocess of this gallery. Mounted by the manager itself, not by a tab: the Photos tab (the uploader)
 * and the Settings tab (the Processing card) unmount when the other is open, and a run goes on.
 */
export function useLeaveGuard(galleryId: string): void {
  const uploader = useMemo(() => uploaderFor(galleryId), [galleryId]);
  const feeder = useMemo(() => reprocessFeederFor(galleryId), [galleryId]);
  const uploading = useSyncExternalStore(uploader.subscribe, () => uploader.getSnapshot().running, () => false);
  const feeding = useSyncExternalStore(feeder.subscribe, () => feeder.getSnapshot().running, () => false);
  const busy = uploading || feeding;

  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
}
