'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { useApi } from '@repo/ui/hooks/useApi';
import { FormField, Input } from '@repo/ui/input';
import { RadioCards } from '@repo/ui/radioCards';
import { Segmented } from '@repo/ui/segmented';
import { Toggle } from '@repo/ui/toggle';
import { Caption, Text } from '@repo/ui/typography';

import { ACCESS, DELIVERY, downloadHint, downloadOptions, IDENTIFY, PURPOSES } from '@/components/admin/galleries/choices';
import { FormNote } from '@/components/admin/login/StepHeading';
import {
  LONG_EDGE_MAX,
  LONG_EDGE_MIN,
  QUALITY_MAX,
  QUALITY_MIN,
  type GalleryDefaults,
  type GalleryDefaultsField,
  type Size,
} from '@/lib/settings/parseGalleryDefaultsInput';
import { EMPTY_PRESET } from '@/lib/settings/presets';

import { SettingsCard } from '../SettingsCard';
import { PresetsCard, type PresetView } from './PresetsCard';

type SizeKey = 'display.selection' | 'display.sharing' | 'thumb';
const SIZES: { key: SizeKey; label: string; hint: string }[] = [
  { key: 'display.selection', label: 'Selection previews', hint: 'What a client sees while choosing. Smaller is harder to copy.' },
  { key: 'display.sharing', label: 'Sharing photos', hint: 'What a client sees in a gallery of final photos.' },
  { key: 'thumb', label: 'Thumbnails', hint: 'The grid. Smaller than both of the above.' },
];

const sizeOf = (d: GalleryDefaults, key: SizeKey): Size => (key === 'thumb' ? d.thumb : key === 'display.selection' ? d.display.selection : d.display.sharing);
const withSize = (d: GalleryDefaults, key: SizeKey, size: Size): GalleryDefaults =>
  key === 'thumb' ? { ...d, thumb: size } : { ...d, display: { ...d.display, [key === 'display.selection' ? 'selection' : 'sharing']: size } };

/**
 * Settings → Galleries (plan p04 T4.4): what a new gallery starts with: its purpose, the sizes made
 * at upload, watermarking, access, image delivery, downloads per purpose (plan p09 D9.11) and what
 * visitors are asked (plan p07 D7.23). A gallery that exists keeps its own (D4.3).
 * `initial` is the row as saved: the watermark choice stays the photographer's while no watermark is
 * set (the toggle is then off and disabled, D4.2).
 */
export function GalleriesSection({ initial, hasWatermark, presets }: { initial: GalleryDefaults; hasWatermark: boolean; presets: PresetView[] }) {
  const router = useRouter();
  const [defaults, setDefaults] = useState<GalleryDefaults>(initial);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const save = useApi<GalleryDefaults>('/api/admin/settings/gallery-defaults', { method: 'PATCH' });

  const update = (next: GalleryDefaults) => {
    setDefaults(next);
    setDone(null);
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(null);
    // An empty field would travel as null and read as "missing" (its default): say so instead.
    const empty = SIZES.find(({ key }) => !Object.values(sizeOf(defaults, key)).every(Number.isFinite));
    if (empty) return setError({ field: empty.key, message: `Enter both numbers for ${empty.label.toLowerCase()}.` });
    const result = await save.execute(defaults);
    if (result.error || !result.data) {
      if (result.error?.errorCode === 'ABORT_ERROR') return;
      const details = result.error?.details;
      const message = typeof details?.message === 'string' ? details.message : 'Could not save. Try again.';
      setError({ field: typeof details?.field === 'string' ? details.field : undefined, message });
      return;
    }
    setDefaults(result.data);
    setDone('Saved. New galleries start with these settings.');
    router.refresh();
  };

  const errorFor = (field: GalleryDefaultsField) => (error?.field === field ? error.message : null);
  const sizeInput = (key: SizeKey, part: keyof Size) => {
    const size = sizeOf(defaults, key);
    return (ids: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => (
      <Input
        {...ids}
        type="number"
        inputMode="numeric"
        min={part === 'longEdge' ? LONG_EDGE_MIN : QUALITY_MIN}
        max={part === 'longEdge' ? LONG_EDGE_MAX : QUALITY_MAX}
        value={Number.isFinite(size[part]) ? size[part] : ''}
        onChange={(e) => update(withSize(defaults, key, { ...size, [part]: e.target.value === '' ? Number.NaN : Number(e.target.value) }))}
      />
    );
  };

  // "Save as preset" takes this screen's choices; the look stays the studio's (null).
  const current = {
    ...EMPTY_PRESET,
    purpose: defaults.purpose,
    access: defaults.access,
    display: defaults.display[defaults.purpose],
    thumb: defaults.thumb,
    watermark: hasWatermark && defaults.watermarkSelection,
  };

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
        <SettingsCard id="purpose" title="Purpose" description="Which kind of gallery New gallery starts with.">
          <RadioCards name="purpose" value={defaults.purpose} options={PURPOSES} onChange={(v) => update({ ...defaults, purpose: v })} aria-label="Purpose" />
          <FormNote message={errorFor('purpose')} />
        </SettingsCard>

        <SettingsCard id="sizes" title="Generated sizes" description="Made in your browser at upload. Originals are kept as they are and never shown.">
          <div className="flex flex-col gap-5">
            {SIZES.map(({ key, label, hint }) => (
              <fieldset key={key} className="flex flex-col gap-2">
                <legend className="mb-1">
                  <Text size="body" weight="semibold">
                    {label}
                  </Text>
                  <Caption className="block">{hint}</Caption>
                </legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label={`Long edge (px, ${LONG_EDGE_MIN}–${LONG_EDGE_MAX})`}>{sizeInput(key, 'longEdge')}</FormField>
                  <FormField label={`Quality (${QUALITY_MIN}–${QUALITY_MAX})`}>{sizeInput(key, 'quality')}</FormField>
                </div>
                <FormNote message={errorFor(key)} />
              </fieldset>
            ))}
          </div>
        </SettingsCard>

        <SettingsCard id="watermark" title="Watermark">
          <Toggle
            checked={hasWatermark && defaults.watermarkSelection}
            onCheckedChange={(v) => update({ ...defaults, watermarkSelection: v })}
            disabled={!hasWatermark}
            label="Watermark selection galleries"
            description={hasWatermark ? 'Baked into the previews when you upload. Sharing galleries are never watermarked.' : 'No watermark is set up yet.'}
          />
          {hasWatermark ? null : (
            <Caption>
              <Link href="/admin/settings/watermarks" className="font-medium text-accent-ink underline underline-offset-2">
                Set up a watermark
              </Link>{' '}
              first.
            </Caption>
          )}
          <FormNote message={errorFor('watermarkSelection')} />
        </SettingsCard>

        <SettingsCard id="access" title="Access" description="Who can open a new gallery. A password gallery gets its own password when you create it.">
          <Segmented options={ACCESS} value={defaults.access} onValueChange={(v) => update({ ...defaults, access: v })} aria-label="Access" />
          <FormNote message={errorFor('access')} />
        </SettingsCard>

        <SettingsCard id="delivery" title="Image delivery" description="How a new gallery’s photos reach your client. A gallery keeps its choice once it has photos.">
          <RadioCards name="delivery" value={defaults.delivery} options={DELIVERY} onChange={(v) => update({ ...defaults, delivery: v })} aria-label="Image delivery" />
          <FormNote message={errorFor('delivery')} />
        </SettingsCard>

        <SettingsCard id="downloads" title="Downloads" description="What a new gallery lets your client download. A gallery can change it in its Settings tab.">
          {(['selection', 'sharing'] as const).map((purpose) => (
            <div key={purpose} className="flex flex-col gap-2">
              <Text as="p" size="body-sm" weight="semibold">
                {purpose === 'selection' ? 'Selection galleries' : 'Sharing galleries'}
              </Text>
              <Segmented
                options={downloadOptions(purpose)}
                value={defaults.downloads[purpose]}
                onValueChange={(mode) => update({ ...defaults, downloads: { ...defaults.downloads, [purpose]: mode } })}
                aria-label={purpose === 'selection' ? 'Downloads in selection galleries' : 'Downloads in sharing galleries'}
              />
              <Caption>{downloadHint(defaults.downloads[purpose], purpose)}</Caption>
              <FormNote message={errorFor(`downloads.${purpose}`)} />
            </div>
          ))}
        </SettingsCard>

        <SettingsCard id="identify" title="Ask visitors who they are" description="Before a visitor’s first favourite or download. A gallery can change it in its Settings tab.">
          <RadioCards name="identify" value={defaults.identify} options={IDENTIFY} onChange={(v) => update({ ...defaults, identify: v })} aria-label="Ask visitors who they are" />
          <FormNote message={errorFor('identify')} />
        </SettingsCard>

        <FormNote message={error && !error.field ? error.message : null} />
        <FormNote tone="info" message={done} />
        <div className="flex justify-end">
          <Button type="submit" loading={save.loading}>
            Save
          </Button>
        </div>
      </form>
      <PresetsCard presets={presets} current={current} />
    </div>
  );
}
