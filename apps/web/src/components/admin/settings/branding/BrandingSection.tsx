'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { useApi } from '@repo/ui/hooks/useApi';
import { FormField, Input } from '@repo/ui/input';
import { RadioCards } from '@repo/ui/radioCards';
import { Segmented } from '@repo/ui/segmented';
import { SwatchPicker } from '@repo/ui/swatchPicker';
import { SWATCHES } from '@repo/ui/theme/gallery';
import { galleryAccent } from '@repo/ui/theme/galleryAccent';
import { FAMILIES, PAIRINGS, pairingCovers } from '@repo/ui/theme/galleryFonts';
import { Caption, Display, Text } from '@repo/ui/typography';

import { GALLERY_FONT_CLASSES } from '@/app/galleryFonts';
import { GRIDS, THEMES } from '@/components/admin/galleries/choices';
import { FormNote } from '@/components/admin/login/StepHeading';
import type { Branding, GridStyle } from '@/lib/settings/parseBrandingInput';
import { LOGO_MAX_PX, LOGO_SLOTS, logoFor, type LogoSlot } from '@/lib/settings/parseLogo';

import { SettingsCard } from '../SettingsCard';
import { GridDiagram } from './GridDiagram';
import { LogoField } from './LogoField';

const SAMPLE_TITLE = 'Maria & Jonas';

/** Whether a swatch is lightened on dark galleries to stay readable (D4.5). */
const lightenedOnDark = (accent: string) =>
  galleryAccent(accent, 'dark').accent.DEFAULT.toUpperCase() !== (SWATCHES.find((s) => s.id === accent)?.hex ?? '').toUpperCase();

/**
 * Settings → Branding (plan p04 T4.4): the look new galleries start from: accent, theme, typography
 * and grid, saved together. A gallery that exists keeps its own look (D4.3). The preview paints a
 * miniature gallery in light and dark with the real attributes (D4.6), so it shows what a client sees.
 */
export function BrandingSection({
  initial,
  studioName,
  logoUrls,
  canUseLogo,
}: {
  initial: Branding;
  studioName: string;
  /** Where each saved logo loads from (the public media domain; the dev route locally). */
  logoUrls: Record<LogoSlot, string | null>;
  /** Without the public media domain (production), a logo cannot be uploaded (D4.14's rule). */
  canUseLogo: boolean;
}) {
  const router = useRouter();
  const [branding, setBranding] = useState<Branding>(initial);
  const [sample, setSample] = useState(SAMPLE_TITLE);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const save = useApi<Branding>('/api/admin/settings/branding', { method: 'PATCH' });

  const set = <K extends keyof Branding>(field: K, value: Branding[K]) => {
    setBranding((b) => ({ ...b, [field]: value }));
    setDone(null);
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(null);
    const result = await save.execute(branding);
    if (result.error || !result.data) {
      if (result.error?.errorCode === 'ABORT_ERROR') return;
      const details = result.error?.details;
      const message = typeof details?.message === 'string' ? details.message : 'Could not save. Try again.';
      setError({ field: typeof details?.field === 'string' ? details.field : undefined, message });
      return;
    }
    setBranding(result.data);
    setDone('Saved. New galleries start with this look.');
    router.refresh();
  };

  const errorFor = (field: keyof Branding) => (error?.field === field ? error.message : null);
  // The preview shows a saved logo (its URL is known); a new upload shows in its own field until saved.
  const savedLogoSrc = (key: string | undefined) => LOGO_SLOTS.map((slot) => (key && initial.logo[slot]?.key === key ? logoUrls[slot] : null)).find(Boolean) ?? null;
  const pairingOptions = PAIRINGS.map((p) => ({
    value: p.id,
    label: p.label,
    description: pairingCovers(p, sample)
      ? `${FAMILIES[p.display].label} + ${FAMILIES[p.text].label}`
      : `${FAMILIES[p.display].label} + ${FAMILIES[p.text].label}. No Cyrillic: the title falls back to ${FAMILIES[p.display].fallback.split(',')[0]}.`,
    preview: (
      <span className={`${GALLERY_FONT_CLASSES} flex w-40 flex-col gap-1 sm:w-64`} data-gallery-font={p.id}>
        <Display size="md" as="span" className="block truncate">
          {sample || SAMPLE_TITLE}
        </Display>
        <Text size="body-sm" tone="ink2" className="truncate">
          A few words from you to your client.
        </Text>
      </span>
    ),
  }));
  const gridOptions = GRIDS.map((g) => ({ value: g.value, label: g.label, preview: <GridDiagram kind={g.value} /> }));

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
      <div className="flex min-w-0 flex-col gap-6">
        <SettingsCard id="logo" title="Logo" description={`Shown in every gallery’s header and in your emails, in place of the studio name. A PNG or WebP, at most 1 MB and ${LOGO_MAX_PX} px; one version is used on both backgrounds.`}>
          {canUseLogo ? null : <FormNote tone="info" message="A logo needs the public media domain (see the deployment guide). The studio name is shown meanwhile." />}
          <div className="grid gap-5 sm:grid-cols-2">
            {LOGO_SLOTS.map((slot) => (
              <LogoField
                key={slot}
                slot={slot}
                value={branding.logo[slot]}
                savedUrl={branding.logo[slot]?.key === initial.logo[slot]?.key ? logoUrls[slot] : null}
                canUse={canUseLogo}
                studioName={studioName}
                onChange={(ref) => set('logo', { ...branding.logo, [slot]: ref })}
              />
            ))}
          </div>
          <FormNote message={errorFor('logo')} />
        </SettingsCard>

        <SettingsCard id="accent" title="Accent colour" description="Buttons, links and the favourite heart in client galleries.">
          <SwatchPicker
            name="accent"
            value={branding.accent}
            swatches={SWATCHES}
            onChange={(v) => set('accent', v)}
            theme={branding.theme === 'dark' ? 'dark' : 'light'}
            aria-label="Accent colour"
          />
          {lightenedOnDark(branding.accent) ? <Caption>On dark galleries this colour is shown a little lighter, so it stays readable.</Caption> : null}
          <FormNote message={errorFor('accent')} />
        </SettingsCard>

        <SettingsCard id="theme" title="Theme" description="Auto follows each visitor’s device: light by day, dark if they prefer it.">
          <Segmented options={THEMES} value={branding.theme} onValueChange={(v) => set('theme', v)} aria-label="Theme" />
          <FormNote message={errorFor('theme')} />
        </SettingsCard>

        <SettingsCard id="typography" title="Gallery typography" description="The title font, with Inter for the text. Type a name to see it in each.">
          <FormField label="Sample title">
            {(ids) => <Input {...ids} value={sample} onChange={(e) => setSample(e.target.value)} maxLength={80} spellCheck={false} />}
          </FormField>
          <RadioCards name="font" value={branding.font} options={pairingOptions} onChange={(v) => set('font', v)} aria-label="Gallery typography" className="sm:grid-cols-1" />
          <FormNote message={errorFor('font')} />
        </SettingsCard>

        <SettingsCard id="grid" title="Grid style" description="How the photos are laid out. A gallery can change it.">
          <RadioCards name="grid" value={branding.grid} options={gridOptions} onChange={(v) => set('grid', v as GridStyle)} aria-label="Grid style" className="sm:grid-cols-1" />
          <FormNote message={errorFor('grid')} />
        </SettingsCard>

        <FormNote message={error && !error.field ? error.message : null} />
        <FormNote tone="info" message={done} />
        <div className="flex justify-end">
          <Button type="submit" loading={save.loading}>
            Save
          </Button>
        </div>
      </div>

      <aside aria-label="Preview" className="flex flex-col gap-3 lg:sticky lg:top-6">
        {(['light', 'dark'] as const).map((theme) => (
          <BrandingPreview key={theme} theme={theme} branding={branding} studioName={studioName} title={sample || SAMPLE_TITLE} logoSrc={savedLogoSrc(logoFor(branding.logo, theme)?.key)} />
        ))}
        <Caption>
          {branding.theme === 'auto'
            ? 'Auto: each visitor sees the one their device prefers.'
            : `New galleries use the ${branding.theme} one; a gallery can switch.`}
        </Caption>
      </aside>
    </form>
  );
}

/** A miniature gallery: the header, the title and the first photos, in the real gallery scope. */
function BrandingPreview({
  theme,
  branding,
  studioName,
  title,
  logoSrc,
}: {
  theme: 'light' | 'dark';
  branding: Branding;
  studioName: string;
  title: string;
  logoSrc: string | null;
}) {
  return (
    <figure className="flex flex-col gap-1.5">
      <div
        data-gallery-root
        data-gallery-theme={theme}
        data-gallery-accent={branding.accent}
        data-gallery-font={branding.font}
        className={`${GALLERY_FONT_CLASSES} flex flex-col gap-3 overflow-hidden rounded-card border border-line bg-ground p-4 text-ink`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
          {logoSrc ? (
            <img src={logoSrc} alt={studioName} className="h-5 max-w-24 object-contain" />
          ) : (
            <Text size="caption" weight="semibold" className="truncate">
              {studioName}
            </Text>
          )}
          <Text size="caption" tone="muted">
            Share
          </Text>
        </div>
        <Display size="md" as="p" className="truncate">
          {title}
        </Display>
        <span className="inline-flex w-fit rounded-button bg-accent px-2.5 py-1 text-caption font-semibold text-inverse">View gallery</span>
        <GridDiagram kind={branding.grid} tone="photo" />
      </div>
      <figcaption>
        <Caption>{theme === 'light' ? 'Light' : 'Dark'}</Caption>
      </figcaption>
    </figure>
  );
}
