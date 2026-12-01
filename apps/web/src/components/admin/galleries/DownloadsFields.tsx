'use client';

import { useId } from 'react';

import { Button } from '@repo/ui/button';
import { FormField, Input } from '@repo/ui/input';
import { RadioCards } from '@repo/ui/radioCards';
import { Segmented } from '@repo/ui/segmented';
import { Caption, Text } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';
import { generatePin, PIN_LENGTH } from '@/lib/downloads/pin';
import type { DownloadMode, VisitorIdentify } from '@/lib/galleries/gallerySettings';
import type { Purpose } from '@/lib/settings/parseGalleryDefaultsInput';

import { DOWNLOAD_LABELS, downloadHint, downloadOptions, IDENTIFY } from './choices';

/**
 * What a client may download (plan p09 D9.11), shared by New gallery and the manager's *Downloads*
 * card: the purpose's three modes. `mode: null` = by purpose: `byPurpose` is what that means here
 * (New gallery: the studio's default; a gallery: the built-in one), shown until the photographer
 * picks one.
 */
export function DownloadModeField({
  mode,
  byPurpose,
  purpose,
  onChange,
  error,
  disabled = false,
}: {
  mode: DownloadMode | null;
  byPurpose: DownloadMode;
  purpose: Purpose;
  onChange: (mode: DownloadMode) => void;
  error?: string | null;
  disabled?: boolean;
}) {
  const shown = mode ?? byPurpose;
  return (
    <div className="flex flex-col gap-2">
      <Segmented options={downloadOptions(purpose)} value={shown} onValueChange={onChange} disabled={disabled} aria-label="What your client can download" />
      <Caption>
        {mode === null ? `${DOWNLOAD_LABELS[shown]} for ${purpose} galleries unless you change it. ` : ''}
        {downloadHint(shown, purpose)}
      </Caption>
      <FormNote message={error ?? null} />
    </div>
  );
}

/** Four digits and *Generate* (D9.6). Digits only, as typed. */
export function PinField({
  value,
  onChange,
  label = 'Download PIN',
  error,
  disabled = false,
}: {
  value: string;
  onChange: (pin: string) => void;
  label?: string;
  error?: string | null;
  disabled?: boolean;
}) {
  return (
    <FormField label={label} hint="Four digits. Give it to the people who may download; everyone else can still look." error={error ?? undefined}>
      {(ids) => (
        <div className="flex flex-wrap gap-2">
          <Input
            {...ids}
            inputMode="numeric"
            autoComplete="off"
            maxLength={PIN_LENGTH}
            className="max-w-32 font-mono"
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, PIN_LENGTH))}
          />
          <Button type="button" variant="secondary" onClick={() => onChange(generatePin())} disabled={disabled}>
            Generate
          </Button>
        </div>
      )}
    </FormField>
  );
}

/**
 * What a visitor is asked before their first favourite or download (plan p07 D7.23, p09 D9.4): one
 * setting for both, shown wherever either is on.
 */
export function IdentifyField({
  value,
  onChange,
  error,
  disabled = false,
}: {
  value: VisitorIdentify;
  onChange: (identify: VisitorIdentify) => void;
  error?: string | null;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Text as="p" size="body-sm" weight="semibold" id={id}>
        Ask visitors who they are
      </Text>
      <RadioCards name={`${id}-identify`} value={value} options={IDENTIFY} onChange={onChange} disabled={disabled} aria-labelledby={id} />
      <FormNote message={error ?? null} />
    </div>
  );
}
