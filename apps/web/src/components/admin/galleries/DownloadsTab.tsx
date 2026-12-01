'use client';

import { useCallback, useEffect, useState } from 'react';

import { Button } from '@repo/ui/button';
import { DateText } from '@repo/ui/date';
import { Caption, Text } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';
import { SettingsCard } from '@/components/admin/settings/SettingsCard';
import type { DownloadEventView } from '@/lib/downloads/admin';

import { adminFetch } from './adminFetch';
import { formatBytes } from './upload/format';

/** What an event downloaded, in words (D9.11). */
export function downloadWhat(event: Pick<DownloadEventView, 'kind' | 'setName'>): string {
  switch (event.kind) {
    case 'single':
      return 'One photo';
    case 'set':
      return event.setName ? `Set: ${event.setName}` : 'A set since deleted';
    case 'all':
      return 'All photos';
    case 'favourites':
      return 'Their favourites';
  }
}

/** "12 photos · 340.2 MB" (no size for web copies, whose size is not stored). */
export function downloadCount(event: Pick<DownloadEventView, 'photos' | 'bytes'>): string {
  const photos = event.photos === 1 ? '1 photo' : `${event.photos} photos`;
  return event.bytes > 0 ? `${photos} · ${formatBytes(event.bytes)}` : photos;
}

const SIZE_WORDS = { web: 'Web size', full: 'Full resolution' } as const;

/**
 * The manager's *Downloads* tab (plan p09 D9.11): who downloaded what, when and at which size, newest
 * first, 50 at a time with *Load more*. A table from `sm` up, a list on a phone. One row per action:
 * a ZIP is one row however many requests it took. `version` reloads it (the tab opened again).
 */
export function DownloadsTab({ galleryId, version }: { galleryId: string; version: number }) {
  const [events, setEvents] = useState<DownloadEventView[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/admin/galleries/${galleryId}/downloads`;

  const load = useCallback(
    async (cursor: string | null, signal?: AbortSignal) => {
      setBusy(true);
      const result = await adminFetch<DownloadEventView[]>(cursor ? `${url}?cursor=${encodeURIComponent(cursor)}` : url, { signal });
      if (signal?.aborted) return;
      setBusy(false);
      if (!result.ok) return setError(result.error);
      setError(null);
      setEvents((current) => (cursor ? [...current, ...result.data] : result.data));
      setNext(typeof result.body.next === 'string' ? result.body.next : null);
      setLoaded(true);
    },
    [url],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(null, controller.signal);
    return () => controller.abort();
  }, [load, version]);

  return (
    <SettingsCard id="downloads-list" title="Downloads" description="Who saved what, newest first. A ZIP is one row, however many photos it holds.">
      <FormNote message={error} />
      {!loaded && !error ? <Caption>Loading…</Caption> : null}
      {loaded && events.length === 0 ? <Caption>No downloads yet</Caption> : null}
      {events.length > 0 ? (
        <>
          <ul className="flex flex-col divide-y divide-line sm:hidden">
            {events.map((e) => (
              <li key={e.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <Text as="p" weight="semibold" className="min-w-0 break-words">
                    {e.visitor}
                  </Text>
                  <Caption>
                    <DateText value={e.createdAt} style="dateTime" />
                  </Caption>
                </div>
                {e.email ? <Caption className="break-all">{e.email}</Caption> : null}
                <Text as="p" size="body-sm">
                  {downloadWhat(e)} · {SIZE_WORDS[e.size]} · <span className="whitespace-nowrap">{downloadCount(e)}</span>
                </Text>
              </li>
            ))}
          </ul>
          <table className="hidden w-full border-collapse text-left sm:table">
            <thead>
              <tr className="border-b border-line">
                {['Who', 'What', 'Size', 'Photos', 'When'].map((h) => (
                  <th key={h} scope="col" className="py-2 pr-4 align-bottom font-normal last:pr-0">
                    <Caption>{h}</Caption>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="py-3 pr-4 align-top">
                    <Text as="p" size="body-sm" weight="semibold" className="break-words">
                      {e.visitor}
                    </Text>
                    {e.email ? <Caption className="block break-all">{e.email}</Caption> : null}
                  </td>
                  <td className="py-3 pr-4 align-top">
                    <Text size="body-sm">{downloadWhat(e)}</Text>
                  </td>
                  <td className="py-3 pr-4 align-top">
                    <Text size="body-sm">{SIZE_WORDS[e.size]}</Text>
                  </td>
                  <td className="py-3 pr-4 align-top">
                    <Text size="body-sm" className="whitespace-nowrap tabular-nums">
                      {downloadCount(e)}
                    </Text>
                  </td>
                  <td className="py-3 align-top">
                    <Text size="body-sm">
                      <DateText value={e.createdAt} style="dateTime" />
                    </Text>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
      {next ? (
        <Button variant="secondary" className="self-center" loading={busy} onClick={() => void load(next)}>
          Load more
        </Button>
      ) : null}
    </SettingsCard>
  );
}
