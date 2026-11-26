'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useId, useRef, useState } from 'react';

import { Segmented } from '@repo/ui/segmented';
import { TabPanel, Tabs } from '@repo/ui/tabs';
import { Caption } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';
import type { GallerySort } from '@/lib/galleries/gallerySettings';
import { SettingsCard } from '@/components/admin/settings/SettingsCard';

import { adminFetch } from './adminFetch';
import { BulkBar } from './BulkBar';
import { DeleteGalleryCard } from './DeleteGalleryCard';
import { PhotoGrid } from './PhotoGrid';
import { SaveAsPresetCard } from './SaveAsPresetCard';
import { SetsRail, type ManagerSet } from './SetsRail';
import { GalleryUploader, type UploadProfile } from './upload/GalleryUploader';

export type ManagerGallery = {
  id: string;
  coverPhotoId: string | null;
  sort: GallerySort;
  sets: ManagerSet[];
  /** The processing snapshot and watermark URL the uploader draws with. */
  upload: UploadProfile;
  /** Photos still `uploading` on the server (the uploader's banner). */
  unfinishedUploads: number;
};

type Tab = 'photos' | 'settings';
const TABS = [
  { value: 'photos', label: 'Photos' },
  { value: 'settings', label: 'Settings' },
] as const;
const SORTS = [
  { value: 'filename', label: 'Filename' },
  { value: 'taken', label: 'Capture time' },
  { value: 'custom', label: 'Custom' },
] as const;

type GalleryResponse = UploadProfile & {
  cover_photo_id: string | null;
  settings: { sort: GallerySort };
  sets: ManagerSet[];
  unfinishedUploads?: number;
};

/**
 * The gallery manager (plan p05 → Screens): *Photos* (sets rail, the uploader, grid, selection, bulk
 * bar) and *Settings* (order, save as preset, delete). Selections, Downloads and
 * Activity tabs come with Phases 8, 9 and 11. Every change reloads the gallery from the API.
 */
export function GalleryManager({ initial, title }: { initial: ManagerGallery; title: string }) {
  const tabsId = useId();
  const [tab, setTab] = useState<Tab>('photos');
  const [gallery, setGallery] = useState(initial);
  const [setId, setSetId] = useState(initial.sets[0]?.id ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  /** Where focus goes after a bulk action: the bar it was in is gone with the selection. */
  const photosRef = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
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
      sets,
      // The dev read route's watermark URL expires: take the fresh one.
      upload: { processing, watermark, imageUrl },
      unfinishedUploads: result.data.unfinishedUploads ?? 0,
    });
    setSetId((current) => (sets.some((s) => s.id === current) ? current : (sets[0]?.id ?? '')));
    setSelected(new Set());
    setVersion((v) => v + 1);
    // The header (server-rendered: counts, status) follows the change.
    router.refresh();
  }, [initial.id, router]);

  async function changeSort(sort: GallerySort) {
    const result = await adminFetch(`/api/admin/galleries/${initial.id}`, { method: 'PATCH', body: { sort } });
    setError(result.ok ? null : result.error);
    if (result.ok) await reload();
  }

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
            {setId ? <PhotoGrid galleryId={gallery.id} setId={setId} coverId={gallery.coverPhotoId} version={version} selected={selected} onSelectedChange={setSelected} /> : null}
            {selected.size > 0 ? (
              <BulkBar
                galleryId={gallery.id}
                selected={[...selected]}
                sets={gallery.sets}
                currentSet={setId}
                onDone={() => void reload().then(() => photosRef.current?.focus())}
                onError={setError}
              />
            ) : null}
          </div>
        </div>
      </TabPanel>
      <TabPanel id={tabsId} value="settings" selected={tab === 'settings'}>
        <div className="flex flex-col gap-6">
          <SettingsCard id="order" title="Order" description="How photos are ordered in every set, for you and your client.">
            <Segmented options={SORTS} value={gallery.sort} onValueChange={(sort) => void changeSort(sort)} aria-label="Photo order" />
            <Caption>Changing the order re-sorts every photo in the gallery.</Caption>
          </SettingsCard>
          <SaveAsPresetCard galleryId={gallery.id} />
          <DeleteGalleryCard galleryId={gallery.id} title={title} />
        </div>
      </TabPanel>
    </div>
  );
}
