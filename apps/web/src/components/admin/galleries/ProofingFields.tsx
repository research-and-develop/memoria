'use client';

import { FormField, Input } from '@repo/ui/input';
import { Segmented } from '@repo/ui/segmented';
import { Toggle } from '@repo/ui/toggle';
import { Caption, Text } from '@repo/ui/typography';
import type { ProofingValue } from './proofingValue';

/**
 * The client proofing fields (plan p07 T7.8, D7.2, D7.23), shared by New gallery and the manager's
 * *Client proofing* card: the switch, the number included, filenames, notes on photos and retouch requests (M2). What
 * visitors are asked is its own field (`IdentifyField`, D7.23): downloads ask it too (p09 D9.4).
 * *How they choose* (M3, D7.18): hearts, or approve and reject; choosing the second turns *Show filenames*
 * on (D7.2: commercial clients sign off frames by name), which the photographer can still turn off.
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
          <div className="flex flex-col gap-2">
            <Text as="p" size="body-sm" weight="semibold">
              How they choose
            </Text>
            <Segmented
              options={[
                { value: 'favourites', label: 'Hearts' },
                { value: 'approval', label: 'Approve or reject' },
              ]}
              value={value.mode}
              onValueChange={(mode) => onChange({ ...value, mode, filenames: mode === 'approval' ? true : value.filenames })}
              disabled={disabled}
              aria-label="How they choose"
            />
            <Caption>
              {value.mode === 'approval'
                ? 'Your client approves or rejects each photo. What they approve is their selection.'
                : 'Your client hearts the photos they want. Their hearts are their selection.'}
            </Caption>
          </div>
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
          <Toggle
            checked={value.retouch}
            onCheckedChange={(retouch) => onChange({ ...value, retouch })}
            disabled={disabled}
            label="Retouch requests"
            description="Your client can ask for a retouch: remove an object, black & white, brighter, crop tighter, skin softening."
          />
        </>
      ) : null}
    </>
  );
}
