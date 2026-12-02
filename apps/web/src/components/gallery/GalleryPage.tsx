'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@repo/ui/button';
import { TabPanel } from '@repo/ui/tabs';
import { Text } from '@repo/ui/typography';

import type { GalleryPageView } from '@/lib/edge/gallery/view';

import { Cover } from './Cover';
import { DownloadsProvider } from './downloads/context';
import { PhotoDownload } from './downloads/DownloadButton';
import { DownloadStatus } from './downloads/DownloadStatus';
import { PinDialog } from './downloads/PinDialog';
import { browserDownloadDeps } from './downloads/save';
import { DownloadStore } from './downloads/store';
import { ZipButton } from './downloads/ZipButton';
import { ZipPanel } from './downloads/ZipPanel';
import { GalleryHeader } from './GalleryHeader';
import { stripContinueParam, usePreviewToken } from './hooks';
import { Lightbox } from './Lightbox';
import { mediaRoot, toPhotoRef, type PhotoRef } from './media';
import { closePhoto, openPhoto, showPhoto, usePhotoHash, useSelectionHash } from './photoHash';
import { PhotoGrid } from './PhotoGrid';
import { ProofingProvider } from './proofing/context';
import { FavouritesBar } from './proofing/FavouritesBar';
import { ApprovalButtons } from './proofing/ApprovalButtons';
import { HeartButton } from './proofing/HeartButton';
import { IdentifyDialog } from './proofing/IdentifyDialog';
import { NotesPanel } from './proofing/NotesPanel';
import { RetouchChips } from './proofing/RetouchChips';
import { SelectionReview } from './proofing/SelectionReview';
import { ProofingStore, browserDeps } from './proofing/store';
import { SETS_ID, SetNav } from './SetNav';
import { useSetPages } from './useSetPages';
import { IdentityProvider } from './visitor/context';
import { VisitorIdentityStore } from './visitor/VisitorIdentityStore';

export const PHOTOS_ID = 'photos';

/** Pages a link to a photo may load while looking for it in its set (each page is 500 rows read). */
export const SEEK_PAGES = 4;

function scrollToPhotos() {
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.getElementById(PHOTOS_ID)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
}

/**
 * A gallery a visitor may see (plan p06 T6.5): the header (studio, Share, the sets), the cover, the
 * welcome note (plain text), and the selected set's photos in the gallery's grid; the next 500 load
 * as the visitor nears the end (or on *Show more photos*). The open photo is the hash (`#p=<id>`,
 * `photoHash.ts`): opening one pushes it, the lightbox replaces it, Back or Esc closes it.
 */
export function GalleryPage({ view }: { view: GalleryPageView }) {
  const { gallery, sets } = view;
  const preview = usePreviewToken();
  useEffect(() => stripContinueParam(), []);
  // Public media domain, or the protected image route with the preview token (D6.23).
  const media = useMemo(() => mediaRoot({ media: view.media, slug: gallery.slug, delivery: gallery.delivery }, preview), [view.media, gallery.slug, gallery.delivery, preview]);
  const [setId, setSetId] = useState<string | null>(view.page?.setId ?? sets[0]?.id ?? null);
  const { pages, load, loading, failed } = useSetPages(gallery.slug, view.page, preview);
  const current = setId ? pages[setId] : undefined;
  const photos = useMemo(() => (current?.photos ?? []).map(toPhotoRef), [current?.photos]);
  const set = sets.find((s) => s.id === setId);

  // Proofing (plan p07 D7.20): one store per page, from the view's settings and the visitor's state.
  const store = useMemo(
    () => (view.proofing ? new ProofingStore({ slug: gallery.slug, proofing: view.proofing, me: view.me }, browserDeps()) : null),
    [view.proofing, view.me, gallery.slug],
  );
  // The page being hidden (a tab switch, closing it): what is queued goes now, outliving the page.
  useEffect(() => {
    if (!store) return;
    const onHide = () => {
      if (document.visibilityState === 'hidden') void store.flush({ keepalive: true });
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [store]);
  const reviewing = useSelectionHash() && store !== null;

  // Who the visitor is (p09 D9.4): the proofing store on a gallery with hearts, else a store of its own
  // when the gallery offers downloads. One identity serves both.
  const identity = useMemo(
    () =>
      store ??
      (view.downloads
        ? new VisitorIdentityStore(
            { slug: gallery.slug, identify: view.downloads.identify, turnstileSiteKey: view.downloads.turnstileSiteKey, me: view.me },
            { fetch: (input, init) => fetch(input, init), reload: () => window.location.reload() },
          )
        : null),
    [store, view.downloads, view.me, gallery.slug],
  );
  // Downloads (plan p09 T9.3): one store per page; the ZIP panel registers its runner on it.
  const downloads = useMemo(
    () =>
      view.downloads && identity
        ? new DownloadStore(
            { slug: gallery.slug, galleryTitle: gallery.title, sets: sets.map((s) => ({ id: s.id, name: s.name })), downloads: view.downloads, identity },
            browserDownloadDeps(),
          )
        : null,
    [view.downloads, identity, gallery.slug, gallery.title, sets],
  );
  // Leaving during a ZIP asks first (D9.8, *The client*).
  useEffect(() => {
    if (!downloads) return;
    const onLeave = (e: BeforeUnloadEvent) => {
      if (downloads.getSnapshot().zip?.status === 'running') e.preventDefault();
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [downloads]);

  // The review shows every selected photo: load the sets' further pages while one is missing. In approval
  // mode its *Undecided* tab lists every photo, so all the pages load (D7.18).
  const approval = store?.verdictsShown ?? false;
  const known = useMemo(() => {
    const map = new Map<string, PhotoRef>();
    for (const page of Object.values(pages)) for (const p of page.photos) map.set(p[0], toPhotoRef(p));
    return map;
  }, [pages]);
  useEffect(() => {
    if (!reviewing || !store || loading) return;
    const missing = approval || [...store.getSnapshot().favourites].some((id) => !known.has(id));
    if (!missing) return;
    const unloaded = sets.find((s) => !pages[s.id] && failed !== s.id);
    if (unloaded) {
      void load(unloaded.id, null);
      return;
    }
    const more = sets.find((s) => pages[s.id]?.next && failed !== s.id);
    if (more) void load(more.id, pages[more.id]!.next);
  }, [reviewing, store, approval, loading, known, sets, pages, failed, load]);
  const everyPhoto = useMemo(() => (approval ? sets.flatMap((s) => (pages[s.id]?.photos ?? []).map(toPhotoRef)) : []), [approval, sets, pages]);
  const photoTotal = useMemo(() => sets.reduce((sum, s) => sum + s.count, 0), [sets]);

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
    if (photo) openPhoto(photo.id);
  };

  // The open photo. A link may name one not loaded yet: look a few pages further in this set, then in
  // the other loaded sets; not found → the hash is dropped.
  const openId = usePhotoHash();
  const openIndex = openId ? photos.findIndex((p) => p.id === openId) : -1;
  const sought = useRef<{ id: string; pages: number } | null>(null);
  useEffect(() => {
    if (!openId || openIndex >= 0 || !setId) return;
    if (loading || (!current && failed !== setId)) return;
    if (sought.current?.id !== openId) sought.current = { id: openId, pages: 0 };
    if (current?.next && failed !== setId && sought.current.pages < SEEK_PAGES) {
      sought.current.pages += 1;
      loadMore();
      return;
    }
    const other = Object.entries(pages).find(([id, page]) => id !== setId && page.photos.some(([pid]) => pid === openId));
    if (other) setSetId(other[0]);
    else closePhoto();
  }, [openId, openIndex, setId, loading, current, failed, pages, loadMore]);

  // Next past the last loaded photo: when the next page arrives, its first photo.
  const advanceFrom = useRef<number | null>(null);
  const nextPage = useCallback(() => {
    advanceFrom.current = photos.length - 1;
    loadMore();
  }, [photos.length, loadMore]);
  useEffect(() => {
    const from = advanceFrom.current;
    if (from === null) return;
    const next = photos[from + 1];
    if (next) {
      advanceFrom.current = null;
      showPhoto(next.id);
    } else if (!current?.next || failed === setId) advanceFrom.current = null;
  }, [photos, current?.next, failed, setId]);

  const grid = setId ? (
    <>
      <PhotoGrid
        photos={photos}
        total={set?.count ?? photos.length}
        kind={gallery.grid}
        media={media}
        galleryId={gallery.id}
        protect={gallery.protect}
        onOpen={open}
        overlay={
          store || downloads
            ? (photo, label) => (
                <div className="flex items-center gap-2">
                  {downloads ? <PhotoDownload photoId={photo.id} label={label} variant="tile" /> : null}
                  {store ? <HeartButton photoId={photo.id} label={label} /> : null}
                  {store ? <ApprovalButtons photoId={photo.id} label={label} /> : null}
                </div>
              )
            : undefined
        }
      />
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
    <IdentityProvider value={identity}>
      <DownloadsProvider value={downloads}>
        <ProofingProvider value={store}>
          <main id="gallery" className="min-h-dvh bg-ground text-ink max-sm:pb-24">
            <GalleryHeader
              studio={view.studio}
              theme={gallery.theme}
              title={gallery.title}
              actions={reviewing ? null : <ZipButton scope={{ kind: 'all' }} label="Download all" />}
            >
              {setId && !reviewing ? <SetNav sets={sets} value={setId} onChange={setSetId} /> : null}
            </GalleryHeader>
            <FavouritesBar />
            <IdentifyDialog studioName={view.studio.name} theme={gallery.theme} purpose={store ? 'favourites' : 'downloads'} />
            <PinDialog studioName={view.studio.name} />
            <DownloadStatus />
            {downloads ? <ZipPanel sets={sets} /> : null}
            {reviewing ? (
              <SelectionReview studioName={view.studio.name} media={media} galleryId={gallery.id} photoOf={(id) => known.get(id) ?? null} all={everyPhoto} total={photoTotal} />
            ) : (
              <>
                <Cover gallery={gallery} media={media} onView={scrollToPhotos} />
                {gallery.welcome ? (
                  <Text as="p" size="body-lg" tone="ink2" className="mx-auto max-w-prose whitespace-pre-line px-4 py-10 text-center">
                    {gallery.welcome}
                  </Text>
                ) : null}
                <section id={PHOTOS_ID} aria-label="Photos" className="mx-auto max-w-content scroll-mt-28 px-1 pt-4 sm:px-8">
                  {setId && sets.length > 1 ? (
                    <TabPanel id={SETS_ID} value={setId} selected className="rounded-control">
                      <div className="flex justify-end px-3 pb-3 sm:px-0">
                        <ZipButton scope={{ kind: 'set', setId }} label="Download set" />
                      </div>
                      {grid}
                    </TabPanel>
                  ) : (
                    grid
                  )}
                </section>
              </>
            )}
            {openIndex >= 0 && !reviewing ? (
              <Lightbox
                photos={photos}
                index={openIndex}
                total={set?.count ?? photos.length}
                hasMore={Boolean(current?.next)}
                media={media}
                galleryId={gallery.id}
                protect={gallery.protect}
                onShow={(i) => {
                  const p = photos[i];
                  if (p) showPhoto(p.id);
                }}
                onLoadMore={loadMore}
                onNextPage={nextPage}
                onClose={closePhoto}
                favourite={
                  store
                    ? (photo, label) =>
                        store.verdictsShown ? (
                          <ApprovalButtons photoId={photo.id} label={label} size="lightbox" />
                        ) : (
                          <HeartButton photoId={photo.id} label={label} size="lightbox" />
                        )
                    : undefined
                }
                onFavourite={store?.heartsShown ? (photo) => store.toggleHeart(photo.id) : undefined}
                onVerdict={store?.verdictsShown ? (photo, value) => store.setVerdict(photo.id, value) : undefined}
                notes={
                  store && (store.notesShown || store.retouchShown)
                    ? (photo) => (
                        <div className="flex flex-col gap-6">
                          <RetouchChips photoId={photo.id} />
                          {store.notesShown ? <NotesPanel photoId={photo.id} studioName={view.studio.name} /> : null}
                        </div>
                      )
                    : undefined
                }
                notesLabel={store?.notesShown && store.retouchShown ? 'Retouch & notes' : store?.retouchShown ? 'Retouch' : 'Notes'}
                download={downloads ? (photo, label) => <PhotoDownload photoId={photo.id} label={label} variant="lightbox" /> : undefined}
              />
            ) : null}
          </main>
        </ProofingProvider>
      </DownloadsProvider>
    </IdentityProvider>
  );
}
