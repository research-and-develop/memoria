'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@repo/ui/button';
import { TabPanel } from '@repo/ui/tabs';
import { Text } from '@repo/ui/typography';

import type { GalleryPageView } from '@/lib/edge/gallery/view';

import { Cover } from './Cover';
import { GalleryHeader } from './GalleryHeader';
import { usePreviewToken } from './hooks';
import { toPhotoRef } from './media';
import { PhotoGrid } from './PhotoGrid';
import { SETS_ID, SetNav } from './SetNav';
import { useSetPages } from './useSetPages';

export const PHOTOS_ID = 'photos';

/** The hash of an open photo (plan p06 D6.16: a link opens it, Back closes it; the lightbox, T6.6). */
export const photoHash = (id: string) => `#p=${id}`;

function scrollToPhotos() {
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.getElementById(PHOTOS_ID)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
}

/**
 * A gallery a visitor may see (plan p06 T6.5): the header (studio, Share, the sets), the cover, the
 * welcome note (plain text), and the selected set's photos in the gallery's grid; the next 500 load
 * as the visitor nears the end (or on *Show more photos*). Opening a photo puts it in the hash.
 */
export function GalleryPage({ view }: { view: GalleryPageView }) {
  const { gallery, sets, media } = view;
  const preview = usePreviewToken();
  const [setId, setSetId] = useState<string | null>(view.page?.setId ?? sets[0]?.id ?? null);
  const { pages, load, loading, failed } = useSetPages(gallery.slug, view.page, preview);
  const current = setId ? pages[setId] : undefined;
  const photos = useMemo(() => (current?.photos ?? []).map(toPhotoRef), [current?.photos]);
  const set = sets.find((s) => s.id === setId);

  // A set seen for the first time: its first page.
  useEffect(() => {
    if (setId && !pages[setId] && failed !== setId) void load(setId, null);
  }, [setId, pages, failed, load]);

  const loadMore = useCallback(() => {
    if (setId && current?.next) void load(setId, current.next);
  }, [setId, current?.next, load]);

  // The next page when the end of the grid comes within ~2 screens.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !current?.next || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && loadMore(), { rootMargin: '1600px 0px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [current?.next, loadMore]);

  const open = (index: number) => {
    const photo = photos[index];
    if (photo) window.location.hash = photoHash(photo.id);
  };

  const grid = setId ? (
    <>
      <PhotoGrid photos={photos} total={set?.count ?? photos.length} kind={gallery.grid} media={media} galleryId={gallery.id} protect={gallery.protect} onOpen={open} />
      <div ref={sentinel} aria-hidden />
      <div className="flex min-h-12 flex-col items-center justify-center gap-3 py-8" aria-live="polite">
        {failed === setId ? (
          <>
            <Text tone="muted">These photos could not be loaded.</Text>
            <Button variant="secondary" size="sm" onClick={() => (current ? loadMore() : void load(setId, null))}>
              Try again
            </Button>
          </>
        ) : current?.next ? (
          <Button variant="secondary" loading={loading} onClick={loadMore}>
            Show more photos
          </Button>
        ) : loading && !current ? (
          <Text tone="muted">Loading…</Text>
        ) : current && photos.length === 0 ? (
          <Text tone="muted">No photos here yet.</Text>
        ) : null}
      </div>
    </>
  ) : (
    <Text as="p" tone="muted" className="py-16 text-center">
      No photos here yet.
    </Text>
  );

  return (
    <main id="gallery" className="min-h-dvh bg-ground text-ink">
      <GalleryHeader studio={view.studio} title={gallery.title}>
        {setId ? <SetNav sets={sets} value={setId} onChange={setSetId} /> : null}
      </GalleryHeader>
      <Cover gallery={gallery} media={media} onView={scrollToPhotos} />
      {gallery.welcome ? (
        <Text as="p" size="body-lg" tone="ink2" className="mx-auto max-w-prose whitespace-pre-line px-4 py-10 text-center">
          {gallery.welcome}
        </Text>
      ) : null}
      <section id={PHOTOS_ID} aria-label="Photos" className="mx-auto max-w-content scroll-mt-28 px-1 pt-4 sm:px-8">
        {setId && sets.length > 1 ? (
          <TabPanel id={SETS_ID} value={setId} selected className="rounded-control">
            {grid}
          </TabPanel>
        ) : (
          grid
        )}
      </section>
    </main>
  );
}
