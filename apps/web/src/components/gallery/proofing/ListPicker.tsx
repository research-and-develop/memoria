'use client';

import { useId, useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { Checkbox, Input } from '@repo/ui/input';
import { Caption, Text } from '@repo/ui/typography';

import { NAMED_LISTS_MAX } from '@/lib/db/queries/favorite_lists/types';
import { LIST_NAME_MAX } from '@/lib/proofing/parseListInput';

import { useProofing, useProofingStore } from './context';

/**
 * *Add to list* (plan p07 T7.11, D7.17) in the lightbox's panel: a checkbox per named list for the
 * photo shown (a proof op each, batched with the hearts), and *New list* (≤ 10, 1–40 characters), which
 * also puts the photo in it. Lists never lock: they stay open after a submit. Hidden in a preview.
 */
export function ListPicker({ photoId }: { photoId: string }) {
  const store = useProofingStore();
  const state = useProofing();
  const headingId = useId();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!store || !state || !store.listsShown) return null;
  const lists = state.lists;
  const full = lists.length >= NAMED_LISTS_MAX;

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!store) return;
    setBusy(true);
    const result = await store.createList(name);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    store.toggleInList(result.id, photoId);
    setAdding(false);
    setName('');
    setError(null);
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <Text as="h3" size="body-sm" weight="semibold" id={headingId}>
        Add to list
      </Text>
      {lists.length === 0 && !adding ? <Caption>Sort photos into your own lists: an album, a print wall, one for grandma.</Caption> : null}
      {lists.length > 0 ? (
        <ul className="flex flex-col">
          {lists.map((list) => (
            <li key={list.id}>
              <Checkbox label={list.name} checked={list.photos.includes(photoId)} onChange={() => store.toggleInList(list.id, photoId)} />
            </li>
          ))}
        </ul>
      ) : null}
      {adding ? (
        <form onSubmit={(e) => void create(e)} noValidate className="flex flex-col gap-2">
          <div className="flex gap-2">
            <Input
              aria-label="New list name"
              value={name}
              maxLength={LIST_NAME_MAX}
              autoComplete="off"
              autoFocus
              onChange={(e) => setName(e.target.value)}
              aria-invalid={error ? true : undefined}
              className="min-w-0 flex-1"
            />
            <Button type="submit" size="md" loading={busy} disabled={name.trim() === ''}>
              Create
            </Button>
          </div>
          {error ? (
            <Text as="p" size="body-sm" tone="alert" role="alert">
              {error}
            </Text>
          ) : null}
          <div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setAdding(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : full ? (
        <Caption>{`You have ${NAMED_LISTS_MAX} lists, the most there can be.`}</Caption>
      ) : (
        <div>
          <Button type="button" variant="secondary" size="sm" onClick={() => setAdding(true)}>
            New list
          </Button>
        </div>
      )}
    </section>
  );
}
