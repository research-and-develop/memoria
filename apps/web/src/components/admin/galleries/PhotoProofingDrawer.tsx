'use client';

import { useEffect, useId, useState } from 'react';

import { Button } from '@repo/ui/button';
import { Dialog } from '@repo/ui/dialog';
import { Pill } from '@repo/ui/layout';
import { Caption, Heading, Text } from '@repo/ui/typography';

import { Icon } from '@/components/admin/icons';
import { NotesThread, type ThreadNote } from '@/components/gallery/proofing/NotesThread';
import type { DrawerVisitor, StudioNote } from '@/lib/proofing/admin';

import { adminFetch } from './adminFetch';

export type DrawerPhoto = { id: string; filename: string };

type Loaded = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; visitors: DrawerVisitor[] };

/**
 * One photo's proofing (plan p07 D7.14, D7.19), opened from the grid's badge: who chose it and each
 * visitor's thread with the studio, to answer or delete in. Opening it marks the photo's notes read;
 * `onChanged` then tells the grid to redraw its badges (also after a reply or a delete).
 */
export function PhotoProofingDrawer({ galleryId, photo, onClose, onChanged }: { galleryId: string; photo: DrawerPhoto | null; onClose: () => void; onChanged: () => void }) {
  const titleId = useId();
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [confirming, setConfirming] = useState<{ visitorId: string; note: ThreadNote } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const photoId = photo?.id ?? null;
  const base = `/api/admin/galleries/${galleryId}`;

  useEffect(() => {
    if (!photoId) return;
    const controller = new AbortController();
    setLoaded({ state: 'loading' });
    setConfirming(null);
    setDeleteError(null);
    void adminFetch<{ visitors: DrawerVisitor[] }>(`${base}/photos/${photoId}/proofing`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setLoaded(result.ok ? { state: 'ready', visitors: result.data.visitors } : { state: 'error', message: result.error });
    });
    void adminFetch<{ marked: number }>(`${base}/photos/${photoId}/proofing/read`, { method: 'POST', body: {}, signal: controller.signal }).then((result) => {
      if (result.ok && result.data.marked > 0) onChanged();
    });
    return () => controller.abort();
    // Not on `onChanged`: the parent's callback changing must not reload the drawer.
  }, [base, photoId]);

  const update = (visitorId: string, change: (notes: StudioNote[]) => StudioNote[]) =>
    setLoaded((current) => (current.state === 'ready' ? { state: 'ready', visitors: current.visitors.map((v) => (v.id === visitorId ? { ...v, notes: change(v.notes) } : v)) } : current));

  async function reply(visitorId: string, body: string): Promise<string | null> {
    if (!photoId) return null;
    const result = await adminFetch<StudioNote>(`${base}/notes`, { body: { photoId, visitorId, body } });
    if (!result.ok) return result.error;
    update(visitorId, (notes) => [...notes, result.data]);
    onChanged();
    return null;
  }

  async function remove() {
    if (!confirming) return;
    const { visitorId, note } = confirming;
    const result = await adminFetch<Record<string, never>>(`${base}/notes/${note.id}`, { method: 'DELETE' });
    // Already gone (404) is what was asked for.
    if (!result.ok && result.code !== 'NOT_FOUND') {
      setDeleteError(result.error);
      return;
    }
    update(visitorId, (notes) => notes.filter((n) => n.id !== note.id));
    setConfirming(null);
    setDeleteError(null);
    onChanged();
  }

  return (
    <Dialog variant="drawer" open={photo !== null} onClose={onClose} aria-labelledby={titleId}>
      <div className="flex h-full flex-col">
        <div className="flex min-h-14 items-center justify-between gap-3 border-b border-line px-4 py-2">
          <div className="min-w-0">
            <Heading level={2} size="title-sm" id={titleId}>
              Client proofing
            </Heading>
            <Caption className="truncate">{photo?.filename}</Caption>
          </div>
          <Button variant="ghost" size="icon" aria-label="Close" className="-mr-2 h-11 w-11" autoFocus onClick={onClose}>
            <Icon name="close" size={20} />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {loaded.state === 'loading' ? <Caption>Loading…</Caption> : null}
          {loaded.state === 'error' ? <Text tone="danger">{loaded.message}</Text> : null}
          {loaded.state === 'ready' && loaded.visitors.length === 0 ? <Caption>No one has chosen this photo, asked for a retouch or written about it yet.</Caption> : null}
          {loaded.state === 'ready' ? (
            <ul className="flex flex-col gap-6">
              {loaded.visitors.map((visitor) => (
                <li key={visitor.id} className="flex flex-col gap-3 border-b border-line pb-6 last:border-b-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <div className="min-w-0">
                      <Text as="p" size="body" weight="semibold" className="truncate">
                        {visitor.label}
                      </Text>
                      {visitor.email ? <Caption className="truncate">{visitor.email}</Caption> : null}
                    </div>
                    {visitor.hearted ? (
                      <Caption>
                        <span aria-hidden="true">♥ </span>In their favourites
                      </Caption>
                    ) : null}
                  </div>
                  {visitor.retouch.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Caption>Asked for</Caption>
                      <ul aria-label={`Retouches ${visitor.label} asked for`} className="contents">
                        {visitor.retouch.map((r) => (
                          <li key={r.kind}>
                            <Pill tone="accent" size="sm">
                              {r.label}
                            </Pill>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {confirming?.visitorId === visitor.id ? (
                    <div role="group" aria-label="Delete this note?" className="flex flex-col gap-2 rounded-control border border-line bg-wash p-3">
                      <Text as="p" size="body-sm">
                        Delete this note? Your client will no longer see it.
                      </Text>
                      {deleteError ? (
                        <Text as="p" size="body-sm" tone="danger" role="alert">
                          {deleteError}
                        </Text>
                      ) : null}
                      <div className="flex gap-2">
                        <Button variant="danger" size="sm" onClick={() => void remove()}>
                          Delete
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => setConfirming(null)}>
                          Keep
                        </Button>
                      </div>
                    </div>
                  ) : null}
                  <NotesThread
                    notes={visitor.notes}
                    you="studio"
                    names={{ visitor: visitor.label, studio: 'You' }}
                    onSend={(body) => reply(visitor.id, body)}
                    onDelete={(note) => {
                      setDeleteError(null);
                      setConfirming({ visitorId: visitor.id, note });
                    }}
                    sendLabel="Answer"
                    placeholder={`Write to ${visitor.label}`}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
