'use client';

import { useCallback, useRef, useState } from 'react';

import { useApi } from '@repo/ui/hooks/useApi';

import type { ViewPage, ViewPhoto } from '@/lib/edge/gallery/view';

export type SetPhotos = { photos: ViewPhoto[]; next: string | null };

/**
 * The photos loaded so far, per set (plan p06 D6.15): the first page comes with the view; a set's
 * first page and every next one are fetched from `/g/<slug>/data` (`{ data }` envelope), in the
 * server's order, the preview token forwarded. A page is appended only if it continues what is
 * there (its cursor is still the set's `next`), so a doubled request cannot duplicate photos. A 401
 * (`GALLERY_LOCKED`: the password changed) reloads the page, which then shows the gate.
 */
export function useSetPages(slug: string, first: ViewPage | null, preview: string | null) {
  const [pages, setPages] = useState<Record<string, SetPhotos>>(() => (first ? { [first.setId]: { photos: first.photos, next: first.next } } : {}));
  const [failed, setFailed] = useState<string | null>(null);
  const { execute, loading } = useApi<ViewPage>(`/g/${slug}/data`);
  const pending = useRef<string | null>(null);

  const load = useCallback(
    async (setId: string, cursor: string | null) => {
      const key = `${setId}|${cursor ?? ''}`;
      if (pending.current === key) return;
      pending.current = key;
      setFailed(null);
      const result = await execute({ set: setId, cursor, preview });
      if (pending.current === key) pending.current = null;
      if (result.error) {
        if (result.error.errorCode === 'ABORT_ERROR') return;
        if (result.error.errorCode === 'GALLERY_LOCKED') {
          window.location.reload();
          return;
        }
        setFailed(setId);
        return;
      }
      const page = result.data;
      if (!page) return;
      setPages((prev) => {
        const before = prev[setId];
        if (cursor === null) return { ...prev, [setId]: { photos: page.photos, next: page.next } };
        if (!before || before.next !== cursor) return prev;
        return { ...prev, [setId]: { photos: [...before.photos, ...page.photos], next: page.next } };
      });
    },
    [execute, preview],
  );

  return { pages, load, loading, failed };
}
