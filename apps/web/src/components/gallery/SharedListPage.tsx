'use client';

import { useMemo } from 'react';

import { Caption, Display, Text } from '@repo/ui/typography';

import type { GalleryPageView, ViewSharedList } from '@/lib/edge/gallery/view';

import { GalleryHeader } from './GalleryHeader';
import { usePreviewToken } from './hooks';
import { Lightbox } from './Lightbox';
import { mediaRoot, toPhotoRef } from './media';
import { closePhoto, openPhoto, showPhoto, usePhotoHash } from './photoHash';
import { PhotoGrid } from './PhotoGrid';

/**
 * A shared list (plan p07 D7.17, `/g/<slug>?list=<token>`): read-only. The gallery's header, the list's
 * name and whose it is ("Shared by Maria"), its photos in the gallery's grid and the lightbox, and nothing
 * to change: no heart, no verdict, no download. `worker.ts` only builds this view past the gallery's access.
 */
export function SharedListPage({ view, list }: { view: GalleryPageView; list: ViewSharedList }) {
  const { gallery } = view;
  const preview = usePreviewToken();
  const media = useMemo(() => mediaRoot({ media: view.media, slug: gallery.slug, delivery: gallery.delivery }, preview), [view.media, gallery.slug, gallery.delivery, preview]);
  const photos = useMemo(() => list.photos.map(toPhotoRef), [list.photos]);
  const openId = usePhotoHash();
  const openIndex = openId ? photos.findIndex((p) => p.id === openId) : -1;

  return (
    <main id="gallery" className="min-h-dvh bg-ground text-ink">
      <GalleryHeader studio={view.studio} theme={gallery.theme} title={gallery.title} />
      <section aria-labelledby="shared-list-title" className="mx-auto flex max-w-content flex-col gap-6 px-4 pb-16 pt-8 sm:px-8">
        <div className="flex flex-col gap-2">
          <Caption>{gallery.title}</Caption>
          <Display size="md" as="h1" id="shared-list-title">
            {list.name}
          </Display>
          <Text as="p" tone="ink2">{`Shared by ${list.sharedBy} · ${photos.length === 1 ? '1 photo' : `${photos.length} photos`}`}</Text>
        </div>
        {photos.length === 0 ? (
          <Text as="p" tone="muted">
            This list has no photos yet.
          </Text>
        ) : (
          <PhotoGrid
            photos={photos}
            total={photos.length}
            kind={gallery.grid}
            media={media}
            galleryId={gallery.id}
            protect={gallery.protect}
            onOpen={(index) => {
              const photo = photos[index];
              if (photo) openPhoto(photo.id);
            }}
          />
        )}
      </section>
      {openIndex >= 0 ? (
        <Lightbox
          photos={photos}
          index={openIndex}
          total={photos.length}
          hasMore={false}
          media={media}
          galleryId={gallery.id}
          protect={gallery.protect}
          onShow={(i) => {
            const p = photos[i];
            if (p) showPhoto(p.id);
          }}
          onLoadMore={() => {}}
          onNextPage={() => {}}
          onClose={closePhoto}
        />
      ) : null}
    </main>
  );
}
