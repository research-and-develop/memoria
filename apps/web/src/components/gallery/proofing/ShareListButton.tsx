'use client';

import { useState } from 'react';

import { Button } from '@repo/ui/button';
import { FormField, Input } from '@repo/ui/input';
import { Caption, Text } from '@repo/ui/typography';

import { useProofingStore } from './context';
import type { ListState } from './store';

/**
 * *Share list* / *Stop sharing* (plan p07 D7.17), in a list's review card. Sharing gives a read-only link
 * (`/g/<slug>?list=…`) that still opens only through the gallery's password; asking again gives the same
 * link (the page knows only that a list is shared, so *Copy link* asks for it). *Stop sharing* ends every
 * link at once.
 */
export function ShareListButton({ list }: { list: ListState }) {
  const store = useProofingStore();
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  if (!store) return null;

  async function share() {
    if (!store) return;
    setBusy(true);
    setError(null);
    const result = await store.setListSharing(list.id, true);
    setBusy(false);
    if (!result.ok || !result.url) return setError(result.ok ? 'The link could not be made. Try again.' : result.message);
    setLink(result.url);
    try {
      await navigator.clipboard.writeText(result.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function stop() {
    if (!store) return;
    setBusy(true);
    setError(null);
    const result = await store.setListSharing(list.id, false);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setLink(null);
    setCopied(false);
  }

  return (
    <div className="flex flex-col gap-2">
      {list.shared ? (
        <>
          <Text as="p" size="body-sm" tone="ink2">
            Shared: anyone with the link can see this list, but not change it.
          </Text>
          {link ? (
            <FormField label="Link to this list">{(ids) => <Input {...ids} readOnly value={link} onFocus={(e) => e.currentTarget.select()} />}</FormField>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" loading={busy} onClick={() => void share()}>
              {copied ? 'Link copied' : 'Copy link'}
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void stop()}>
              Stop sharing
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button variant="secondary" size="sm" loading={busy} onClick={() => void share()}>
            Share list
          </Button>
        </div>
      )}
      {list.shared ? null : <Caption>A read-only link. If the gallery has a password, it is still asked.</Caption>}
      {error ? (
        <Text as="p" size="body-sm" tone="alert" role="alert">
          {error}
        </Text>
      ) : null}
    </div>
  );
}
