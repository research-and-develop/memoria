'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { Button } from '@repo/ui/button';
import { FormField, Input } from '@repo/ui/input';
import { Segmented } from '@repo/ui/segmented';
import { Caption, Text } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';
import { SettingsCard } from '@/components/admin/settings/SettingsCard';
import type { FeederSnapshot } from '@/lib/images/reprocessFeeder';
import type { UploadSnapshot } from '@/lib/images/uploader';
import { reprocessFeederFor, uploaderFor } from '@/lib/images/uploaderStore';

import { adminFetch } from './adminFetch';
import { plural } from './upload/format';
import { processOptionsOf, type UploadProfile } from './upload/GalleryUploader';
import { uploadSummary } from './upload/UploadPanel';

const WATERMARK = [
  { value: 'studio', label: 'Studio watermark' },
  { value: 'none', label: 'None' },
] as const;
type Size = { longEdge: number; quality: number };
const IDLE_FEEDER: FeederSnapshot = { running: false, left: 0, skipped: 0, error: null };

/** The profile in words. Pure. */
export function profileWords(profile: UploadProfile): string {
  const { display, thumb } = profile.processing;
  return `Display copies ${display.longEdge} px at quality ${display.quality}; thumbnails ${thumb.longEdge} px at quality ${thumb.quality}; ${profile.watermark ? 'watermarked' : 'no watermark'}.`;
}

/**
 * Processing (plan p05 M5, T5.13b, open question 19): the gallery's profile, how many photos were made
 * with an older one, and *Reprocess* — the browser fetches their originals and makes new previews with the
 * current profile (`reprocessFeeder.ts` into the gallery's uploader). *Change the profile* sets new sizes
 * or the watermark (a new profile: every photo then reads as older until reprocessed).
 */
export function ProcessingCard({ galleryId, profile, version, onChanged }: { galleryId: string; profile: UploadProfile; version: number; onChanged: () => void }) {
  const feeder = useMemo(() => reprocessFeederFor(galleryId), [galleryId]);
  const uploader = useMemo(() => uploaderFor(galleryId), [galleryId]);
  const fed = useSyncExternalStore(feeder.subscribe, feeder.getSnapshot, () => IDLE_FEEDER);
  const upload = useSyncExternalStore(uploader.subscribe, uploader.getSnapshot, () => null as UploadSnapshot | null);
  const [stale, setStale] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [display, setDisplay] = useState<Size>(profile.processing.display);
  const [thumb, setThumb] = useState<Size>(profile.processing.thumb);
  const [watermark, setWatermark] = useState<'studio' | 'none'>(profile.watermark ? 'studio' : 'none');
  const [saving, setSaving] = useState(false);
  const options = useMemo(() => processOptionsOf(profile), [profile]);
  const running = fed.running || (upload?.running ?? false);

  const loadStale = useCallback(async () => {
    const result = await adminFetch<{ photoIds: string[] }>(`/api/admin/galleries/${galleryId}/revisions/stale`);
    if (result.ok) setStale(result.data.photoIds);
    else setError(result.error);
  }, [galleryId]);

  // On open, after every reload of the gallery, and when a run ends.
  useEffect(() => {
    void loadStale();
  }, [loadStale, version, running]);

  async function save() {
    setSaving(true);
    const body = { display, thumb, watermark };
    const result = await adminFetch(`/api/admin/galleries/${galleryId}/processing`, { method: 'PATCH', body });
    setSaving(false);
    setError(result.ok ? null : result.error);
    if (result.ok) onChanged();
  }

  const size = (label: string, value: Size, set: (next: Size) => void) => (
    <fieldset className="flex flex-col gap-3">
      <legend className="font-sans text-body-sm font-semibold text-ink">{label}</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Long edge (px, 400–4096)">
          {(ids) => <Input {...ids} type="number" min={400} max={4096} value={value.longEdge} onChange={(e) => set({ ...value, longEdge: Number(e.target.value) })} />}
        </FormField>
        <FormField label="Quality (40–95)">
          {(ids) => <Input {...ids} type="number" min={40} max={95} value={value.quality} onChange={(e) => set({ ...value, quality: Number(e.target.value) })} />}
        </FormField>
      </div>
    </fieldset>
  );

  return (
    <SettingsCard id="processing" title="Processing" description="How the previews your client sees are made from your originals.">
      <Text size="body-sm">{profileWords(profile)}</Text>
      {running ? (
        <div className="flex flex-wrap items-center gap-3" role="status">
          <Text size="body-sm" weight="semibold">
            {upload && upload.files.length > 0 ? uploadSummary(upload, Date.now()) : 'Reprocessing…'}
            {fed.left > 0 ? ` · ${fed.left} still to fetch` : ''}
          </Text>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              feeder.cancel();
              uploader.cancel();
            }}
          >
            Stop
          </Button>
        </div>
      ) : stale && stale.length > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <Caption>{plural(stale.length, 'photo was', 'photos were')} made with an older profile.</Caption>
          <Button size="sm" disabled={!options} onClick={() => options && feeder.start(stale, options)}>
            Reprocess {plural(stale.length, 'photo', 'photos')}
          </Button>
        </div>
      ) : stale ? (
        <Caption>Every photo was made with this profile.</Caption>
      ) : null}
      {fed.skipped > 0 && !running ? <Caption>{plural(fed.skipped, 'photo was', 'photos were')} skipped: deleted or still uploading.</Caption> : null}
      <FormNote message={fed.error ?? error} />
      <details className="font-sans text-body-sm text-ink-2">
        <summary className="cursor-pointer font-semibold text-ink coarse:py-[13px]">Change the profile</summary>
        <div className="mt-3 flex flex-col gap-4">
          {size('Display copies', display, setDisplay)}
          {size('Thumbnails', thumb, setThumb)}
          <Segmented options={WATERMARK} value={watermark} onValueChange={setWatermark} aria-label="Watermark" className="self-start" />
          <Caption>Saving changes nothing already made: Reprocess then makes the previews again.</Caption>
          <Button size="sm" className="self-start" disabled={saving || running} onClick={() => void save()}>
            Save profile
          </Button>
        </div>
      </details>
    </SettingsCard>
  );
}
