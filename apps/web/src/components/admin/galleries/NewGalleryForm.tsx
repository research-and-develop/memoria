'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { DateText } from '@repo/ui/date';
import { useApi } from '@repo/ui/hooks/useApi';
import { FormField, Input, Select } from '@repo/ui/input';
import { RadioCards } from '@repo/ui/radioCards';
import { Segmented } from '@repo/ui/segmented';
import { SwatchPicker } from '@repo/ui/swatchPicker';
import { SWATCHES } from '@repo/ui/theme/gallery';
import { PAIRINGS } from '@repo/ui/theme/galleryFonts';
import { Toggle } from '@repo/ui/toggle';
import { Caption, Display, Mono, Text } from '@repo/ui/typography';

import { GALLERY_FONT_CLASSES } from '@/app/galleryFonts';
import { FormNote } from '@/components/admin/login/StepHeading';
import { SettingsCard } from '@/components/admin/settings/SettingsCard';
import { generatePin } from '@/lib/downloads/pin';
import type { DownloadMode, GalleryGrid, GallerySort, GalleryTheme, VisitorIdentify } from '@/lib/galleries/gallerySettings';
import { generateGalleryPassword, PASSWORD_MAX, PASSWORD_MIN } from '@/lib/galleries/password';
import { slugBase as slugFromTitle, SUFFIX_LENGTH } from '@/lib/galleries/slug';
import { applyPreset, defaultChoices, type GalleryChoices } from '@/lib/galleries/presetChoices';
import { DOWNLOAD_MODES_BY_PURPOSE, type DeliveryMode, type GalleryDefaults, type Size } from '@/lib/settings/parseGalleryDefaultsInput';
import { presetSummary, type PresetSettings } from '@/lib/settings/presets';

import { ACCESS, DELIVERY, GRIDS, PURPOSES, THEMES } from './choices';
import { DownloadModeField, IdentifyField, PinField } from './DownloadsFields';
import { ProofingFields } from './ProofingFields';
import { proofingBody, type ProofingValue } from './proofingValue';
import { browserStorage, clearDraft, DRAFT_SAVE_DELAY_MS, readDraft, writeDraft, type DraftFields, type NewGalleryDraft } from './newGalleryDraft';

type Branding = { theme: GalleryTheme; accent: string; font: string; grid: GalleryGrid };
type Purpose = 'selection' | 'sharing';
type Access = 'link' | 'password';
type Created = { id: string; slug: string };

const SORTS = [
  { value: 'filename', label: 'Filename' },
  { value: 'taken', label: 'Capture time' },
  { value: 'custom', label: 'Custom' },
] as const;

/**
 * New gallery (plan p05 → Screens): one column of cards in the mockup's order, a live cover preview on
 * the right from `lg`. Everything starts from the studio's defaults (Phase 4); the purpose sets the
 * preview size and whether the watermark is baked. Create → the gallery's page.
 */
export type PresetOption = { id: string; name: string; builtin: boolean; settings: PresetSettings };

export function NewGalleryForm({
  defaults,
  branding,
  watermark,
  presets = [],
}: {
  defaults: GalleryDefaults;
  branding: Branding;
  watermark: { kind: 'none' | 'image' | 'text'; label: string };
  /** The built-ins, then the studio's own (Phase 4 D4.19): "Start from" lays one over the defaults. */
  presets?: PresetOption[];
}) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [shootDate, setShootDate] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [slugBase, setSlugBase] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<Purpose>(defaults.purpose);
  const [access, setAccess] = useState<Access>(defaults.access);
  // Not in presets (D6.22); kept in the draft, so a restore never falls back to public links.
  const [delivery, setDelivery] = useState<DeliveryMode>(defaults.delivery);
  const [password, setPassword] = useState('');
  const [theme, setTheme] = useState<GalleryTheme>(branding.theme);
  const [accent, setAccent] = useState(branding.accent);
  const [font, setFont] = useState(branding.font);
  const [grid, setGrid] = useState<GalleryGrid>(branding.grid);
  const [sort, setSort] = useState<GallerySort>('filename');
  const [welcome, setWelcome] = useState('');
  const [presetId, setPresetId] = useState('');
  const hasWatermark = watermark.kind !== 'none';
  const [watermarkOn, setWatermarkOn] = useState(hasWatermark && defaults.purpose === 'selection' && defaults.watermarkSelection);
  const [display, setDisplay] = useState<Record<Purpose, Size>>(defaults.display);
  const [thumb, setThumb] = useState<Size>(defaults.thumb);
  // Client proofing (plan p07 T7.8): `enabled` stays null (by purpose) until the switch is flipped.
  const [proofingEnabled, setProofingEnabled] = useState<boolean | null>(null);
  const [proofingMode, setProofingMode] = useState<'favourites' | 'approval'>('favourites');
  const [included, setIncluded] = useState('');
  const [filenames, setFilenames] = useState(false);
  const [notes, setNotes] = useState(true);
  const [retouch, setRetouch] = useState(true);
  const [identify, setIdentify] = useState<VisitorIdentify>(defaults.identify);
  const proofing: ProofingValue = { enabled: proofingEnabled, mode: proofingMode, included, filenames, notes, retouch };
  const setProofing = (next: ProofingValue) => {
    setProofingEnabled(next.enabled);
    setProofingMode(next.mode);
    setIncluded(next.included);
    setFilenames(next.filenames);
    setNotes(next.notes);
    setRetouch(next.retouch);
  };
  // Downloads (plan p09 D9.11): null = the studio's default for the purpose, until one is picked. A
  // pick the purpose does not offer (after switching purpose) reads as null again.
  const [downloadPick, setDownloadPick] = useState<DownloadMode | null>(null);
  const downloadChoice = downloadPick !== null && DOWNLOAD_MODES_BY_PURPOSE[purpose].includes(downloadPick) ? downloadPick : null;
  const downloadsInForce = downloadChoice ?? defaults.downloads[purpose];
  // The PIN (D9.6) is never kept in the draft, like the password; only the switch is.
  const [downloadPinOn, setDownloadPinOn] = useState(false);
  const [downloadPin, setDownloadPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const proofingOn = proofingEnabled ?? purpose === 'selection';
  const { execute, loading, error } = useApi<Created>('/api/admin/galleries', { method: 'POST' });

  // The draft (T5.13): saved while the form differs from how it opened, offered back on the next
  // visit until the photographer restores it, discards it or starts typing (which replaces it).
  const fields: DraftFields = { title, shootDate, clientName, clientEmail, slugBase, purpose, access, delivery, theme, accent, font, grid, sort, welcome, presetId, watermarkOn, display, thumb, proofingEnabled, included, filenames, notes, retouch, identify, downloadMode: downloadPick, downloadPinOn };
  const fieldsJson = JSON.stringify(fields);
  const [initialJson] = useState(fieldsJson);
  const dirty = fieldsJson !== initialJson;
  const [offer, setOffer] = useState<NewGalleryDraft | null>(null);
  const created = useRef(false);
  useEffect(() => setOffer(readDraft(browserStorage(), Date.now())), []);
  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => {
      if (!created.current) writeDraft(browserStorage(), JSON.parse(fieldsJson) as DraftFields, Date.now());
    }, DRAFT_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [fieldsJson, dirty]);

  const restore = (draft: NewGalleryDraft) => {
    const f = draft.fields;
    if (f.title !== undefined) setTitle(f.title);
    if (f.shootDate !== undefined) setShootDate(f.shootDate);
    if (f.clientName !== undefined) setClientName(f.clientName);
    if (f.clientEmail !== undefined) setClientEmail(f.clientEmail);
    if (f.slugBase !== undefined) setSlugBase(f.slugBase);
    if (f.purpose !== undefined) setPurpose(f.purpose);
    if (f.access !== undefined) setAccess(f.access);
    if (f.delivery !== undefined) setDelivery(f.delivery);
    if (f.theme !== undefined) setTheme(f.theme);
    if (f.accent !== undefined) setAccent(f.accent);
    if (f.font !== undefined) setFont(f.font);
    if (f.grid !== undefined) setGrid(f.grid);
    if (f.sort !== undefined) setSort(f.sort);
    if (f.welcome !== undefined) setWelcome(f.welcome);
    if (f.presetId !== undefined) setPresetId(presets.some((p) => p.id === f.presetId) ? f.presetId : '');
    if (f.watermarkOn !== undefined) setWatermarkOn(hasWatermark && f.watermarkOn);
    if (f.display !== undefined) setDisplay(f.display);
    if (f.thumb !== undefined) setThumb(f.thumb);
    if (f.proofingEnabled !== undefined) setProofingEnabled(f.proofingEnabled);
    if (f.included !== undefined) setIncluded(f.included);
    if (f.filenames !== undefined) setFilenames(f.filenames);
    if (f.notes !== undefined) setNotes(f.notes);
    if (f.retouch !== undefined) setRetouch(f.retouch);
    if (f.identify !== undefined) setIdentify(f.identify);
    if (f.downloadMode !== undefined) setDownloadPick(f.downloadMode);
    if (f.downloadPinOn !== undefined) setDownloadPinOn(f.downloadPinOn);
    setOffer(null);
  };
  const discard = () => {
    clearDraft(browserStorage());
    setOffer(null);
  };

  const details = error?.details as { field?: string; message?: string } | undefined;
  const field = details?.field;
  // The user-facing sentence is `details.message`; `error` itself is the code's English summary.
  const message = error ? (details?.message ?? 'The gallery could not be created. Try again.') : null;
  const errorFor = (name: string) => (name === 'downloadPin' && pinError ? pinError : field === name ? message : null);
  const readable = slugBase ?? slugFromTitle(title);

  // "Start from" (T5.10): the defaults, then the preset's non-null fields over them. Title, date,
  // client and password stay as typed; a password preset only switches access to Password.
  const startFrom = (id: string) => {
    setPresetId(id);
    const base = defaultChoices(defaults, branding, hasWatermark);
    const preset = presets.find((p) => p.id === id);
    const c: GalleryChoices = preset ? applyPreset(base, preset.settings, { defaults, hasWatermark }) : base;
    setPurpose(c.purpose);
    setAccess(c.access);
    setDisplay(c.display);
    setThumb(c.thumb);
    setWatermarkOn(c.watermark);
    setTheme(c.theme);
    setAccent(c.accent);
    setFont(c.font);
    setGrid(c.grid);
    setSort(c.sort);
    setWelcome(c.welcome);
  };
  const chosen = presets.find((p) => p.id === presetId);

  const choosePurpose = (next: Purpose) => {
    setPurpose(next);
    setWatermarkOn(hasWatermark && next === 'selection' && defaults.watermarkSelection);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const withPin = downloadPinOn && downloadsInForce !== 'off';
    if (withPin && downloadPin.length !== 4) return setPinError('Enter four digits, or press Generate.');
    setPinError(null);
    const result = await execute({
      title,
      shootDate: shootDate || null,
      clientName: clientName || null,
      clientEmail: clientEmail || null,
      slugBase,
      purpose,
      access,
      password: access === 'password' ? password : null,
      delivery,
      display: display[purpose],
      thumb,
      watermark: watermarkOn,
      theme,
      accent,
      font,
      grid,
      sort,
      ...(welcome ? { welcome } : {}),
      ...proofingBody(proofing),
      identify,
      downloads: { mode: downloadChoice },
      downloadPin: withPin ? downloadPin : null,
    });
    if (result.data) {
      created.current = true;
      clearDraft(browserStorage());
      router.push(`/admin/galleries/${result.data.id}`);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
      <div className="flex min-w-0 flex-col gap-6">
        {offer && !dirty ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3">
            <Text as="p" size="body-sm">
              You have an unsaved gallery{offer.fields.title ? <> “{offer.fields.title}”</> : null} from <DateText value={offer.savedAt} style="dateTime" />.
              {offer.fields.access === 'password' ? ' Its password was not saved.' : null}
            </Text>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={discard}>
                Discard
              </Button>
              <Button type="button" size="sm" onClick={() => restore(offer)}>
                Restore
              </Button>
            </div>
          </div>
        ) : null}

        {presets.length > 0 ? (
          <SettingsCard id="start" title="Start from" description="A preset sets some choices below; you can still change any of them.">
            <FormField label="Preset" hint={chosen ? presetSummary(chosen.settings) : 'Your defaults from Settings → Galleries and → Branding.'}>
              {(ids) => (
                <Select {...ids} value={presetId} onChange={(e) => startFrom(e.target.value)}>
                  <option value="">Your defaults</option>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.builtin ? '' : ' (yours)'}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            {welcome ? <Caption>This preset adds a welcome note; edit it later in the gallery’s Settings tab.</Caption> : null}
          </SettingsCard>
        ) : null}

        <SettingsCard id="details" title="Details">
          <FormField label="Gallery name" error={errorFor('title')}>
            {(ids) => <Input {...ids} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required autoComplete="off" />}
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Shoot date" error={errorFor('shootDate')}>
              {(ids) => <Input {...ids} type="date" value={shootDate} onChange={(e) => setShootDate(e.target.value)} />}
            </FormField>
            <FormField label="Client name" error={errorFor('clientName')}>
              {(ids) => <Input {...ids} value={clientName} onChange={(e) => setClientName(e.target.value)} maxLength={80} autoComplete="off" />}
            </FormField>
          </div>
          <FormField label="Client email" hint="Used when you email the gallery link." error={errorFor('clientEmail')}>
            {(ids) => <Input {...ids} type="email" value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} autoComplete="off" />}
          </FormField>
          <FormField
            label="Gallery address"
            hint={
              <>
                <Mono size="caption">/g/{readable}</Mono>
                <Mono size="caption" className="text-ink-faint">
                  -{'x'.repeat(SUFFIX_LENGTH)}
                </Mono>{' '}
                — the random part is added when the gallery is created, so the link can’t be guessed.
              </>
            }
            error={errorFor('slugBase')}
          >
            {(ids) => (
              <Input
                {...ids}
                value={readable}
                onChange={(e) => setSlugBase(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40) || null)}
                autoComplete="off"
              />
            )}
          </FormField>
        </SettingsCard>

        <SettingsCard id="purpose" title="Purpose" description="This choice sets the image sizes and watermark for this gallery’s uploads.">
          <RadioCards name="purpose" value={purpose} options={PURPOSES} onChange={choosePurpose} aria-label="Purpose" />
          <details className="font-sans text-body-sm text-ink-2">
            <summary className="cursor-pointer font-semibold text-ink coarse:py-[13px]">Advanced: preview size</summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <FormField label="Long edge (px)" error={errorFor('display')}>
                {(ids) => (
                  <Input
                    {...ids}
                    type="number"
                    min={400}
                    max={4096}
                    value={display[purpose].longEdge}
                    onChange={(e) => setDisplay({ ...display, [purpose]: { ...display[purpose], longEdge: Number(e.target.value) } })}
                  />
                )}
              </FormField>
              <FormField label="Quality (40–95)">
                {(ids) => (
                  <Input
                    {...ids}
                    type="number"
                    min={40}
                    max={95}
                    value={display[purpose].quality}
                    onChange={(e) => setDisplay({ ...display, [purpose]: { ...display[purpose], quality: Number(e.target.value) } })}
                  />
                )}
              </FormField>
            </div>
          </details>
        </SettingsCard>

        <SettingsCard id="access" title="Who can open it">
          <Segmented options={ACCESS} value={access} onValueChange={setAccess} aria-label="Who can open it" />
          {access === 'password' ? (
            <div className="flex flex-wrap items-end gap-3">
              <FormField label="Password" hint={`${PASSWORD_MIN}–${PASSWORD_MAX} characters. Your client types it once per device.`} error={errorFor('password')} className="min-w-0 flex-1">
                {(ids) => <Input {...ids} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" spellCheck={false} />}
              </FormField>
              <Button type="button" variant="secondary" onClick={() => setPassword(generateGalleryPassword())}>
                Generate
              </Button>
            </div>
          ) : (
            <Caption>The link contains a random part; anyone you send it to can open the gallery.</Caption>
          )}
        </SettingsCard>

        <SettingsCard id="delivery" title="Image delivery" description="Fixed once the gallery has photos: they are stored for this choice.">
          <RadioCards name="delivery" value={delivery} options={DELIVERY} onChange={setDelivery} aria-label="Image delivery" />
          <FormNote message={errorFor('delivery')} />
        </SettingsCard>

        <SettingsCard id="look" title="Look">
          <Segmented options={THEMES} value={theme} onValueChange={setTheme} aria-label="Theme" />
          <SwatchPicker name="accent" value={accent} swatches={SWATCHES} onChange={setAccent} theme={theme === 'dark' ? 'dark' : 'light'} aria-label="Accent colour" />
          <FormField label="Typography">
            {(ids) => (
              <Select {...ids} value={font} onChange={(e) => setFont(e.target.value)}>
                {PAIRINGS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                    {p.scripts.includes('cyrillic') ? '' : ' (Latin only)'}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <Segmented options={GRIDS} value={grid} onValueChange={setGrid} aria-label="Grid style" />
        </SettingsCard>

        <SettingsCard id="order" title="Order" description="Lightroom exports are numbered in shooting order, so filename usually works best.">
          <Segmented options={SORTS} value={sort} onValueChange={setSort} aria-label="Photo order" />
        </SettingsCard>

        <SettingsCard id="proofing" title="Client proofing" description="How your client chooses their favourites. You can change this later in the gallery’s Settings tab.">
          <ProofingFields value={proofing} purpose={purpose} onChange={setProofing} errorFor={errorFor} />
        </SettingsCard>

        <SettingsCard id="downloads" title="Downloads" description="What your client can save from the gallery. You can change this later in the gallery’s Settings tab.">
          <DownloadModeField mode={downloadChoice} byPurpose={defaults.downloads[purpose]} purpose={purpose} onChange={setDownloadPick} error={errorFor('downloads.mode')} />
          {downloadsInForce !== 'off' ? (
            <>
              <Toggle
                checked={downloadPinOn}
                onCheckedChange={(on) => {
                  setDownloadPinOn(on);
                  if (on && !downloadPin) setDownloadPin(generatePin());
                }}
                label="Protect downloads with a 4-digit PIN"
                description="Guests can still look; only people with the PIN can download. You see it in Share."
              />
              {downloadPinOn ? <PinField value={downloadPin} onChange={setDownloadPin} error={errorFor('downloadPin')} /> : null}
            </>
          ) : null}
        </SettingsCard>

        {proofingOn || downloadsInForce !== 'off' ? (
          <SettingsCard id="visitors" title="Visitors" description="Asked once per device, before a visitor’s first favourite or download.">
            <IdentifyField value={identify} onChange={setIdentify} error={errorFor('identify')} />
          </SettingsCard>
        ) : null}

        <SettingsCard id="watermark" title="Watermark">
          <Toggle
            checked={watermarkOn}
            onCheckedChange={setWatermarkOn}
            disabled={!hasWatermark}
            label="Watermark the previews"
            description={hasWatermark ? `${watermark.label} — baked into the previews when you upload. You can change it later and reprocess.` : 'Set up a watermark in Settings → Watermarks first.'}
          />
        </SettingsCard>

        <FormNote message={!field ? message : null} />
        <div className="flex justify-end">
          <Button type="submit" size="lg" disabled={loading || !title.trim()}>
            {loading ? 'Creating…' : 'Create gallery'}
          </Button>
        </div>
      </div>

      <aside aria-label="Cover preview" className="order-first lg:sticky lg:top-6 lg:order-none">
        <div
          data-gallery-root
          data-gallery-theme={theme}
          data-gallery-accent={accent}
          data-gallery-font={font}
          className={`${GALLERY_FONT_CLASSES} flex aspect-[4/5] flex-col justify-end gap-2 rounded-card bg-wash p-6 text-ink`}
        >
          <Text size="caption" tone="muted">
            {shootDate || 'Shoot date'}
          </Text>
          <Display size="md" as="p">
            {title || 'Gallery name'}
          </Display>
          <span className="inline-flex w-fit rounded-button bg-accent px-3 py-1.5 text-body-sm font-semibold text-inverse">View gallery</span>
        </div>
      </aside>
    </form>
  );
}
