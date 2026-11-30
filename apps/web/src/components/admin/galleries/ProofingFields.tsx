'use client';

import { useId } from 'react';

import { FormField, Input } from '@repo/ui/input';
import { RadioCards } from '@repo/ui/radioCards';
import { Toggle } from '@repo/ui/toggle';
import { Text } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';

import { IDENTIFY } from './choices';
import type { ProofingValue } from './proofingValue';

/**
 * The client proofing fields (plan p07 T7.8, D7.2, D7.23), shared by New gallery and the manager's
 * *Client proofing* card: the switch, the number included, filenames, notes on photos (M2) and what
 * visitors are asked. *How they choose* (M3) and the retouch switch (T7.10) come with their features.
 */
export function ProofingFields({
  value,
  purpose,
  onChange,
  errorFor,
  disabled = false,
}: {
  value: ProofingValue;
  purpose: 'selection' | 'sharing';
  onChange: (next: ProofingValue) => void;
  errorFor: (field: string) => string | null;
  disabled?: boolean;
}) {
  const askedId = useId();
  const on = value.enabled ?? purpose === 'selection';
  return (
    <>
      <Toggle
        checked={on}
        onCheckedChange={(enabled) => onChange({ ...value, enabled })}
        disabled={disabled}
        label="Let your client choose favourites"
        description={
          value.enabled === null
            ? `${on ? 'On' : 'Off'} for ${purpose === 'selection' ? 'selection' : 'sharing'} galleries unless you change it.`
            : 'Your client hearts photos and sends you their selection.'
        }
      />
      {on ? (
        <>
          <FormField label="Photos included" hint="Leave blank for no number. Your client sees “12 of 50” as they choose and can go over." error={errorFor('proofing.included')}>
            {(ids) => (
              <Input
                {...ids}
                inputMode="numeric"
                autoComplete="off"
                className="max-w-40"
                value={value.included}
                disabled={disabled}
                onChange={(e) => onChange({ ...value, included: e.target.value.replace(/\D/g, '').slice(0, 4) })}
              />
            )}
          </FormField>
          <Toggle
            checked={value.filenames}
            onCheckedChange={(filenames) => onChange({ ...value, filenames })}
            disabled={disabled}
            label="Show filenames"
            description="Under each photo, so your client can name a frame."
          />
          <Toggle
            checked={value.notes}
            onCheckedChange={(notes) => onChange({ ...value, notes })}
            disabled={disabled}
            label="Notes on photos"
            description="Your client can write to you about a photo. Only you see their notes, and you can answer."
          />
          <div className="flex flex-col gap-2">
            <Text as="p" size="body-sm" weight="semibold" id={askedId}>
              Ask visitors who they are
            </Text>
            <RadioCards name={`${askedId}-identify`} value={value.identify} options={IDENTIFY} onChange={(identify) => onChange({ ...value, identify })} disabled={disabled} aria-labelledby={askedId} />
            <FormNote message={errorFor('identify')} />
          </div>
        </>
      ) : null}
    </>
  );
}
