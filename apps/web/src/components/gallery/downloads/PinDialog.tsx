'use client';

import { useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { Dialog } from '@repo/ui/dialog';
import { FormField, Input } from '@repo/ui/input';
import { Display, Text } from '@repo/ui/typography';

import { useDownloadStore, useDownloads } from './context';

/**
 * The download PIN (plan p09 D9.6): asked before the first download of a PIN gallery, or when the
 * server says the `mk_` cookie is gone. Four digits; a wrong PIN, or too many (`PIN_LOCKED`), says so
 * in the dialog. Cancel stops the download that asked.
 */
export function PinDialog({ studioName }: { studioName: string }) {
  const store = useDownloadStore();
  const state = useDownloads();
  return store && state?.pin ? <PinForm studioName={studioName} /> : null;
}

function PinForm({ studioName }: { studioName: string }) {
  const store = useDownloadStore()!;
  const pin = useDownloads()!.pin!;
  const [value, setValue] = useState('');

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void store.submitPin(value);
  };

  return (
    <Dialog open onClose={() => store.cancelPin()} aria-labelledby="pin-title" className="bg-surface text-ink">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Display size="md" as="h2" id="pin-title">
            Download PIN
          </Display>
          <Text as="p" tone="ink2">
            {`${studioName} protects these downloads with a 4-digit PIN.`}
          </Text>
        </div>
        <FormField label="PIN" error={pin.error}>
          {(ids) => (
            <Input
              {...ids}
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9]*"
              maxLength={4}
              value={value}
              onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 4))}
              autoFocus
            />
          )}
        </FormField>
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="ghost" onClick={() => store.cancelPin()}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={pin.busy} disabled={value.length !== 4}>
            Continue
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
