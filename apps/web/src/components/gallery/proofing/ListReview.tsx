'use client';

import { useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { Input } from '@repo/ui/input';
import { Caption, Heading, Text } from '@repo/ui/typography';

import { LIST_NAME_MAX } from '@/lib/proofing/parseListInput';

import { thumbUrl, type MediaRoot, type PhotoRef } from '../media';
import { useProofingStore } from './context';
import { ShareListButton } from './ShareListButton';
import type { ListState } from './store';

/**
 * One named list in the review (plan p07 T7.11, D7.17): its photos with *Remove*, *Rename* and *Delete
 * list* (asked first: the photos stay in the gallery), and *Share list* / *Stop sharing* (T7.12b). Lists
 * are never submitted and never lock.
 */
export function ListReview({ list, media, galleryId, photoOf }: { list: ListState; media: MediaRoot; galleryId: string; photoOf: (id: string) => PhotoRef | null }) {
  const store = useProofingStore();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(list.name);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!store) return null;

  async function rename(e: FormEvent) {
    e.preventDefault();
    if (!store) return;
    setBusy(true);
    const result = await store.renameList(list.id, name);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setRenaming(false);
    setError(null);
  }

  async function remove() {
    if (!store) return;
    setBusy(true);
    const result = await store.deleteList(list.id);
    setBusy(false);
    if (!result.ok) setError(result.message);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-5 sm:p-6">
        {renaming ? (
          <form onSubmit={(e) => void rename(e)} noValidate className="flex flex-wrap items-center gap-2">
            <Input aria-label="List name" value={name} maxLength={LIST_NAME_MAX} autoComplete="off" autoFocus onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1" />
            <Button type="submit" size="md" loading={busy} disabled={name.trim() === ''}>
              Save
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={() => {
                setRenaming(false);
                setName(list.name);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </form>
        ) : (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Heading level={3} size="title-sm" className="min-w-0 break-words">
              {list.name}
            </Heading>
            <Text as="p" size="body-sm" tone="ink2">
              {list.photos.length === 1 ? '1 photo' : `${list.photos.length} photos`}
            </Text>
          </div>
        )}
        {confirming ? (
          <div role="group" aria-label="Delete this list?" className="flex flex-wrap items-center gap-2">
            <Text as="p" size="body-sm" className="w-full">
              Delete “{list.name}”? Its photos stay in the gallery.
            </Text>
            <Button variant="secondary" size="sm" loading={busy} onClick={() => void remove()}>
              Delete
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Keep
            </Button>
          </div>
        ) : renaming ? null : (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setRenaming(true)}>
              Rename
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
              Delete list
            </Button>
          </div>
        )}
        {error ? (
          <Text as="p" size="body-sm" tone="alert" role="alert">
            {error}
          </Text>
        ) : null}
        {renaming || confirming ? null : <ShareListButton list={list} />}
      </div>
      {list.photos.length === 0 ? (
        <Caption>No photos in this list yet. Open a photo and use Add to list.</Caption>
      ) : (
        <ul aria-label={`Photos in ${list.name}`} className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {list.photos.map((id, i) => {
            const photo = photoOf(id);
            const src = photo ? thumbUrl(media, galleryId, photo) : null;
            return (
              <li key={id} className="relative aspect-square overflow-hidden rounded-control bg-wash" style={photo ? { backgroundColor: photo.color } : undefined}>
                {src ? <img src={src} alt={`Photo ${i + 1} in ${list.name}`} loading="lazy" decoding="async" className="size-full object-cover" /> : <span className="sr-only">{`Photo ${i + 1} in ${list.name}`}</span>}
                <Button variant="scrim" size="sm" pill className="absolute bottom-2 right-2" aria-label={`Remove photo ${i + 1} from ${list.name}`} onClick={() => store.toggleInList(list.id, id)}>
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
