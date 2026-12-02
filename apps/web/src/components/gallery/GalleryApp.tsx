'use client';

import { DateZoneProvider } from '@repo/ui/date';
import { Display, Text } from '@repo/ui/typography';

import { GalleryPage } from './GalleryPage';
import { Gate } from './Gate';
import { SharedListPage } from './SharedListPage';
import { useGalleryView } from './viewStore';

/**
 * The client gallery (plan p06 T6.5). The static shell renders — and hydrates — the fixed
 * placeholder; after that first render the view JSON `worker.ts` injected (`#__gallery`) is read and
 * the gate or the gallery is shown, so the server and client markup always agree (D6.4). No view
 * (the shell opened directly, or an unknown version) → a short notice.
 */
export function GalleryApp() {
  const view = useGalleryView();
  if (view === null) return <main id="gallery" aria-busy="true" />;
  if (view === undefined) {
    return (
      <main id="gallery" className="flex min-h-dvh flex-col items-center justify-center gap-2 bg-ground px-4 text-center text-ink">
        <Display size="md" as="h1">
          This gallery is not available
        </Display>
        <Text tone="muted">Check the link you were sent, or try again later.</Text>
      </main>
    );
  }
  // The studio's locale and time zone (plan p04 T4.11): the gallery has no AppProvider.
  return (
    <DateZoneProvider zone={view.studio}>{view.kind === 'gate' ? <Gate view={view} /> : view.sharedList ? <SharedListPage view={view} list={view.sharedList} /> : <GalleryPage view={view} />}</DateZoneProvider>
  );
}
