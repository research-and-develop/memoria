'use client';

import { useState } from 'react';

import { Button } from '@repo/ui/button';
import { FormField, Input } from '@repo/ui/input';
import { Text } from '@repo/ui/typography';

import { useProofing, useProofingStore } from './context';

/**
 * *Continue on another device* (plan p07 D7.16): a link that opens this selection on another phone or
 * computer, for 7 days, with *Copy*. It says plainly what it is: anyone with the link can change the
 * selection. Shown in the review once the visitor is known.
 */
export function ContinueLink() {
  const store = useProofingStore();
  const state = useProofing();
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  if (!store || !state?.me || store.proofing.readOnly) return null;

  const create = async () => {
    setBusy(true);
    setError(null);
    const result = await store.continueLink();
    setBusy(false);
    if (result.ok) setLink(result.url);
    else setError(result.message);
  };
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section aria-labelledby="continue-title" className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-5 sm:p-6">
      <Text as="h3" id="continue-title" weight="semibold">
        Continue on another device
      </Text>
      <Text as="p" size="body-sm" tone="ink2">
        Open this link on another phone or computer to carry on with the same selection. Anyone with this link can change your selection. It works for 7 days.
      </Text>
      {link ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <FormField label="Your link" className="min-w-0 flex-1">
            {(ids) => <Input {...ids} readOnly value={link} onFocus={(e) => e.currentTarget.select()} />}
          </FormField>
          <Button variant="secondary" onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      ) : (
        <div>
          <Button variant="secondary" loading={busy} onClick={() => void create()}>
            Get a link
          </Button>
        </div>
      )}
      {error ? (
        <Text as="p" size="body-sm" tone="alert" role="alert">
          {error}
        </Text>
      ) : null}
    </section>
  );
}
