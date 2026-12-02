'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useId, useMemo, useRef, useState } from 'react';

import { Segmented } from '@repo/ui/segmented';
import { TabPanel, Tabs } from '@repo/ui/tabs';
import { Caption } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';
import { ConfirmDialog } from '@/components/admin/security/ConfirmDialog';
import { SettingsCard } from '@/components/admin/settings/SettingsCard';
import { downloadMode, type DownloadMode, type Downloads, type GallerySort, type Proofing, type VisitorIdentify } from '@/lib/galleries/gallerySettings';

import { adminFetch } from './adminFetch';
import { BulkBar } from './BulkBar';
import { DeleteGalleryCard } from './DeleteGalleryCard';
import { DeliveryCard } from './DeliveryCard';
import { keyboardMoves, type Placement } from './dropTarget';
import { PhotoGrid } from './PhotoGrid';
import { DownloadsSettingsCard } from './DownloadsSettingsCard';
import { DownloadsTab } from './DownloadsTab';
import { IdentifySettingsCard } from './IdentifySettingsCard';
import { PhotoProofingDrawer, type DrawerPhoto } from './PhotoProofingDrawer';
import { ProcessingCard } from './ProcessingCard';
import { ProofingCard } from './ProofingCard';
import { proofingValue, type ProofingValue } from './proofingValue';
import { ProofingSettingsCard } from './ProofingSettingsCard';
import { SaveAsPresetCard } from './SaveAsPresetCard';
import { SetsRail, type ManagerSet } from './SetsRail';
import { GalleryUploader, processOptionsOf, type UploadProfile } from './upload/GalleryUploader';
import { ReplacePhotoButton } from './upload/ReplaceEdits';
import { useLeaveGuard } from './upload/useLeaveGuard';
import type { ManagerPhoto } from './PhotoGrid';

export type ManagerGallery = {
  id: string;
  coverPhotoId: string | null;
  sort: GallerySort;
  /** Public links, or protected (D6.21–D6.23): changeable until the first photo is uploaded. */
  delivery: 'public' | 'protected';
  sets: ManagerSet[];
  /** The processing snapshot and watermark URL the uploader draws with. */
  upload: UploadProfile;
  /** Photos still `uploading` on the server (the uploader's banner). */
  unfinishedUploads: number;
  purpose: 'selection' | 'sharing';
  /** Client proofing as saved (plan p07 T7.8). */
  proofing: ProofingValue;
  /** What visitors are asked (D7.23), downloads (plan p09 D9.11: null = by purpose) and whether a PIN is set, as saved. */
  identify: VisitorIdentify;
  downloads: { mode: DownloadMode | null; hasPin: boolean };
  /** Submitted client selections: the delete card warns they go with the gallery (D7.19). */
  submittedSelections: number;
};

type Tab = 'photos' | 'settings' | 'downloads';
const TABS = [
  { value: 'photos', label: 'Photos' },
  { value: 'settings', label: 'Settings' },
  { value: 'downloads', label: 'Downloads' },
] as const;
const SORTS = [
  { value: 'filename', label: 'Filename' },
  { value: 'taken', label: 'Capture time' },
  { value: 'custom', label: 'Custom' },
] as const;
const SORT_NAMES: Record<GallerySort, string> = { filename: 'filename', taken: 'capture time', custom: 'your custom order' };
type Filter = 'all' | 'hidden';
const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'hidden', label: 'Hidden' },
] as const;

type GalleryResponse = UploadProfile & {
  cover_photo_id: string | null;
  settings: { sort: GallerySort; proofing: Proofing; identify: VisitorIdentify; downloads: Downloads };
  has_download_pin: boolean;
  delivery: 'public' | 'protected';
  purpose: 'selection' | 'sharing';
  sets: ManagerSet[];
  unfinishedUploads?: number;
  submittedSelections?: number;
};

/**
 * The gallery manager (plan p05 → Screens): *Photos* (sets rail, the uploader, grid, selection, bulk
 * bar) and *Settings* (order, delivery, client proofing and the visitors' selections, downloads and
 * the PIN, what visitors are asked, save as preset, delete) and *Downloads* (who downloaded
 * what, plan p09 D9.11, read each time it opens). Selections and Activity tabs come with Phases 8 and 11. Every change reloads the gallery from the API.
 */
export function GalleryManager({ initial, title }: { initial: ManagerGallery; title: string }) {
  const tabsId = useId();
  useLeaveGuard(initial.id);
  const [tab, setTab] = useState<Tab>('photos');
  const [gallery, setGallery] = useState(initial);
  const [setId, setSetId] = useState(initial.sets[0]?.id ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** T5.13: the grid's filter, its loaded order (the bulk bar's moves), the status of the last drop. */
  const [filter, setFilter] = useState<Filter>('all');
  const [loaded, setLoaded] = useState<{ order: string[]; more: boolean; photos: readonly ManagerPhoto[] }>({ order: [], more: false, photos: [] });
  const [notice, setNotice] = useState<string | null>(null);
  const [leaveCustom, setLeaveCustom] = useState<GallerySort | null>(null);
  const router = useRouter();
  /** Where focus goes after a bulk action: the bar it was in is gone with the selection. */
  const photosRef = useRef<HTMLDivElement>(null);
  /** The photo whose proofing drawer is open (p07 D7.14); a change in it redraws the badges on close. */
  const [drawer, setDrawer] = useState<DrawerPhoto | null>(null);
  const drawerChanged = useRef(false);
  const onDrawerChanged = useCallback(() => {
    drawerChanged.current = true;
  }, []);
  const closeDrawer = () => {
    setDrawer(null);
    if (drawerChanged.current) setVersion((v) => v + 1);
    drawerChanged.current = false;
  };

  /** `keepSelection`: after a move the same photos stay selected, so *Earlier* can be pressed again. */
  const reload = useCallback(async (keepSelection = false) => {
    const result = await adminFetch<GalleryResponse>(`/api/admin/galleries/${initial.id}`);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const sets = result.data.sets;
    const { processing, watermark, imageUrl } = result.data;
    setGallery({
      id: initial.id,
      coverPhotoId: result.data.cover_photo_id,
      sort: result.data.settings.sort,
      delivery: result.data.delivery,
      sets,
      // The dev read route's watermark URL expires: take the fresh one.
      upload: { processing, watermark, imageUrl },
      unfinishedUploads: result.data.unfinishedUploads ?? 0,
      purpose: result.data.purpose,
      proofing: proofingValue(result.data.settings.proofing),
      identify: result.data.settings.identify,
      downloads: { mode: result.data.settings.downloads.mode, hasPin: result.data.has_download_pin },
      submittedSelections: result.data.submittedSelections ?? 0,
    });
    setSetId((current) => (sets.some((s) => s.id === current) ? current : (sets[0]?.id ?? '')));
    if (!keepSelection) setSelected(new Set());
    setVersion((v) => v + 1);
    // The header (server-rendered: counts, status) follows the change.
    router.refresh();
  }, [initial.id, router]);

  async function changeSort(sort: GallerySort) {
    const result = await adminFetch(`/api/admin/galleries/${initial.id}`, { method: 'PATCH', body: { sort } });
    setError(result.ok ? null : result.error);
    if (result.ok) await reload();
  }

  /** A drop or a keyboard move (T5.13): in Filename or Capture-time order it switches the gallery to Custom. */
  const place = useCallback(
    async (placement: Placement) => {
      const result = await adminFetch<{ switched: boolean }>(`/api/admin/galleries/${initial.id}/photos/order`, { method: 'POST', body: { setId, ...placement } });
      setError(result.ok ? null : result.error);
      setNotice(result.ok && result.data.switched ? 'The order is now Custom. Settings → Order switches it back.' : null);
      await reload(true);
    },
    [initial.id, setId, reload],
  );
  const onLoaded = useCallback((order: string[], more: boolean, photos: readonly ManagerPhoto[]) => setLoaded({ order, more, photos }), []);
  const ordering = filter === 'all';
  const options = useMemo(() => processOptionsOf(gallery.upload), [gallery.upload]);
  /** The one selected photo, ready, with its rev: what *Replace…* replaces (plan p05 T5.12). */
  const single = selected.size === 1 ? loaded.photos.find((p) => selected.has(p.id) && p.status === 'ready' && p.rev) : undefined;

  return (
    <div className="flex flex-col gap-5">
      <Tabs id={tabsId} items={TABS} value={tab} onValueChange={setTab} aria-label="Gallery" />
      <FormNote message={error} />
      <TabPanel id={tabsId} value="photos" selected={tab === 'photos'}>
        <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <SetsRail
            galleryId={gallery.id}
            sets={gallery.sets}
            selected={setId}
            onSelect={(id) => {
              setSetId(id);
              setSelected(new Set());
              setNotice(null);
            }}
            onChanged={() => void reload()}
            onError={setError}
          />
          <div ref={photosRef} tabIndex={-1} aria-label="Photos" role="region" className="flex min-w-0 flex-col gap-4 focus:outline-none">
            <GalleryUploader
              galleryId={gallery.id}
              setId={setId}
              sets={gallery.sets}
              profile={gallery.upload}
              unfinished={gallery.unfinishedUploads}
              onPhotosReady={() => void reload()}
              onSetsChanged={() => void reload()}
            />
            {setId ? (
              <div className="flex flex-col gap-3">
                <Segmented
                  options={FILTERS}
                  value={filter}
                  onValueChange={(next) => {
                    setFilter(next);
                    setSelected(new Set());
                  }}
                  aria-label="Show photos"
                  className="self-start"
                />
                {notice ? <Caption role="status">{notice}</Caption> : null}
                <PhotoGrid
                  galleryId={gallery.id}
                  setId={setId}
                  coverId={gallery.coverPhotoId}
                  version={version}
                  selected={selected}
                  onSelectedChange={setSelected}
                  hiddenOnly={filter === 'hidden'}
                  onDrop={ordering ? (placement) => void place(placement) : undefined}
                  onLoaded={onLoaded}
                  onOpenProofing={(photo) => setDrawer({ id: photo.id, filename: photo.filename })}
                />
                <PhotoProofingDrawer galleryId={gallery.id} photo={drawer} onClose={closeDrawer} onChanged={onDrawerChanged} />
              </div>
            ) : null}
            {selected.size > 0 ? (
              <BulkBar
                galleryId={gallery.id}
                selected={[...selected]}
                sets={gallery.sets}
                currentSet={setId}
                onDone={() => void reload().then(() => photosRef.current?.focus())}
                onError={setError}
                moves={ordering ? keyboardMoves(loaded.order, selected, loaded.more) : undefined}
                onPlace={place}
                replace={
                  single ? (
                    <ReplacePhotoButton galleryId={gallery.id} options={options} photo={{ id: single.id, rev: single.rev!, setId, filename: single.filename }} />
                  ) : undefined
                }
              />
            ) : null}
          </div>
        </div>
      </TabPanel>
      <TabPanel id={tabsId} value="settings" selected={tab === 'settings'}>
        <div className="flex flex-col gap-6">
          <SettingsCard id="order" title="Order" description="How photos are ordered in every set, for you and your client.">
            <Segmented
              options={SORTS}
              value={gallery.sort}
              onValueChange={(sort) => (gallery.sort === 'custom' && sort !== 'custom' ? setLeaveCustom(sort) : void changeSort(sort))}
              aria-label="Photo order"
            />
            <Caption>Changing the order re-sorts every photo in the gallery. Custom keeps the current order; drag photos to change it.</Caption>
            <ConfirmDialog
              open={leaveCustom !== null}
              title="Replace your custom order?"
              body={`Every set is re-sorted by ${leaveCustom ? SORT_NAMES[leaveCustom] : ''}. Your custom order cannot be brought back.`}
              confirmLabel="Re-sort"
              onCancel={() => setLeaveCustom(null)}
              onConfirm={async () => {
                const sort = leaveCustom;
                setLeaveCustom(null);
                if (sort) await changeSort(sort);
              }}
            />
          </SettingsCard>
          <DeliveryCard
            galleryId={gallery.id}
            delivery={gallery.delivery}
            locked={gallery.unfinishedUploads > 0 || gallery.sets.some((s) => s.photoCount > 0)}
            onChanged={() => void reload()}
          />
          <ProcessingCard
            key={JSON.stringify(gallery.upload.processing) + String(gallery.upload.watermark !== null)}
            galleryId={gallery.id}
            profile={gallery.upload}
            version={version}
            onChanged={() => void reload()}
          />
          <ProofingSettingsCard key={JSON.stringify(gallery.proofing)} galleryId={gallery.id} purpose={gallery.purpose} saved={gallery.proofing} onChanged={() => void reload()} />
          <ProofingCard galleryId={gallery.id} version={version} />
          <DownloadsSettingsCard
            key={`${gallery.downloads.mode}|${gallery.downloads.hasPin}`}
            galleryId={gallery.id}
            purpose={gallery.purpose}
            saved={gallery.downloads.mode}
            hasPin={gallery.downloads.hasPin}
            onChanged={() => void reload()}
          />
          {(gallery.proofing.enabled ?? gallery.purpose === 'selection') || downloadMode({ downloads: { mode: gallery.downloads.mode } }, gallery.purpose) !== 'off' ? (
            <IdentifySettingsCard key={gallery.identify} galleryId={gallery.id} saved={gallery.identify} onChanged={() => void reload()} />
          ) : null}
          <SaveAsPresetCard galleryId={gallery.id} />
          <DeleteGalleryCard galleryId={gallery.id} title={title} submittedSelections={gallery.submittedSelections} />
        </div>
      </TabPanel>
      <TabPanel id={tabsId} value="downloads" selected={tab === 'downloads'}>
        {tab === 'downloads' ? <DownloadsTab galleryId={gallery.id} version={version} /> : null}
      </TabPanel>
    </div>
  );
}
