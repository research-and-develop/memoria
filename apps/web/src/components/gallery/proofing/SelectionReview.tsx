'use client';

import { useEffect, useRef, useState } from 'react';

import { Button } from '@repo/ui/button';
import { FormField, Textarea } from '@repo/ui/input';
import { Progress } from '@repo/ui/progress';
import { TabPanel, Tabs } from '@repo/ui/tabs';
import { Display, Text } from '@repo/ui/typography';

import { ZipButton } from '../downloads/ZipButton';
import { ChevronLeftIcon } from '../icons';
import { thumbUrl, type MediaRoot, type PhotoRef } from '../media';
import { closeSelection } from '../photoHash';
import { ApprovalButtons } from './ApprovalButtons';
import { ContinueLink } from './ContinueLink';
import { useProofing, useProofingStore } from './context';
import { ListReview } from './ListReview';

export const UNDO_MS = 6000;

/** Approval mode's tabs (D7.18). */
export type ReviewTab = 'approved' | 'rejected' | 'undecided';
const REVIEW_TABS_ID = 'review';
const EMPTY_TAB: Record<ReviewTab, string> = {
  approved: 'No photo approved yet.',
  rejected: 'No photo rejected.',
  undecided: 'Every photo has a verdict.',
};
const NOTE_MAX = 1000;

/** The status line under the count (D7.9: over is allowed, in the alert tone; no price). */
export function selectionStatus(count: number, included: number | null): { text: string; over: boolean } {
  const photos = (n: number) => `${n} photo${n === 1 ? '' : 's'}`;
  if (included === null) return { text: `${photos(count)} selected`, over: false };
  if (count === included) return { text: `Perfect — exactly your ${included}`, over: false };
  if (count < included) {
    const left = included - count;
    return { text: `${left} more included photo${left === 1 ? '' : 's'} available`, over: false };
  }
  return { text: `${count} selected — ${count - included} over the ${included} included`, over: true };
}

/**
 * Review & submit (plan p07 D7.9, D7.20; the ClientSelection mockup), the `#selection` view: Back
 * returns to the grid. The selected photos in a square grid, each with *Remove* (an *Undo* for 6 s; an
 * undo before the flush costs nothing); the count against the number included with the `Progress` and
 * a status line; an optional note; *Submit N photos* (the queue is flushed first). Submitted: "Sent to
 * <studio>" and *Make a change* (reopen). A selected photo not loaded yet shows its placeholder until
 * the page loads it (`photoOf` returns null meanwhile).
 *
 * Approval mode (D7.18): three counts and tabs, *Approved* (the selection that is submitted), *Rejected*
 * and *Undecided* (`all`: every photo of the gallery, which the page loads while the review is open;
 * `total`: the sets' counts). Each tile carries the Approve and Reject buttons instead of *Remove*.
 *
 * Named lists (T7.11, D7.17): a tab each after those (after *Favourites* in favourites mode), showing the
 * list with *Remove*, *Rename* and *Delete list* (`ListReview`). Lists are never submitted.
 */
export function SelectionReview({
  studioName,
  media,
  galleryId,
  photoOf,
  all = [],
  total = 0,
}: {
  studioName: string;
  media: MediaRoot;
  galleryId: string;
  photoOf: (id: string) => PhotoRef | null;
  all?: readonly PhotoRef[];
  total?: number;
}) {
  const store = useProofingStore();
  const state = useProofing();
  const [note, setNote] = useState(state?.me?.selection.note ?? '');
  const [removed, setRemoved] = useState<string | null>(null);
  const undoTimer = useRef<number | null>(null);
  // A verdict tab, 'selection' (favourites mode), or a named list's id (T7.11).
  const [tab, setTab] = useState<string>('approved');

  useEffect(() => {
    document.getElementById('selection-title')?.focus();
    return () => {
      if (undoTimer.current !== null) window.clearTimeout(undoTimer.current);
    };
  }, []);

  if (!store || !state) return null;
  const ids = [...state.favourites];
  const count = ids.length;
  const included = store.proofing.included;
  const status = selectionStatus(count, included);
  const submitted = store.locked;
  const approval = store.verdictsShown || store.proofing.mode === 'approval';
  const rejectedCount = state.rejected.size;
  const undecidedCount = Math.max(0, total - count - rejectedCount);
  const tabIds: Record<ReviewTab, readonly string[]> = {
    approved: ids,
    rejected: [...state.rejected],
    undecided: all.filter((p) => !state.favourites.has(p.id) && !state.rejected.has(p.id)).map((p) => p.id),
  };
  const lists = state.lists;
  const list = lists.find((l) => l.id === tab) ?? null;
  // A list deleted meanwhile, or a mode's tab that does not apply, falls back to the first tab.
  const verdictTab: ReviewTab = tab === 'rejected' || tab === 'undecided' ? tab : 'approved';
  const current = list ? list.id : approval ? verdictTab : 'selection';
  const shown = approval ? tabIds[verdictTab] : ids;
  const tabbed = approval || lists.length > 0;
  const listItems = lists.map((l) => ({ value: l.id, label: l.name, count: l.photos.length }));

  const remove = (id: string) => {
    store.toggleHeart(id);
    setRemoved(id);
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setRemoved(null), UNDO_MS);
  };
  const undo = () => {
    if (removed && !state.favourites.has(removed)) store.toggleHeart(removed);
    setRemoved(null);
  };

  return (
    <section aria-labelledby="selection-title" className="mx-auto flex max-w-content flex-col gap-6 px-4 pb-32 pt-6 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" size="sm" onClick={closeSelection}>
          <ChevronLeftIcon className="size-4" />
          Back to the gallery
        </Button>
        {/* Plan p09 T9.6: the visitor's own favourites as one ZIP, once the hearts queued are saved. */}
        {count > 0 ? <ZipButton scope={{ kind: 'favourites' }} label="Download my favourites" ready={() => store.flushAll()} /> : null}
      </div>
      <Display size="md" as="h2" id="selection-title" tabIndex={-1} className="focus:outline-none">
        Your selection
      </Display>

      <div className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-5 sm:p-6">
        {submitted ? (
          <>
            <Text as="p" weight="semibold">{`Sent to ${studioName}`}</Text>
            <Text as="p" tone="ink2">{`${count} photo${count === 1 ? ' is' : 's are'} on their way. You can still make a change.`}</Text>
            <div>
              <Button variant="secondary" loading={state.busy === 'reopen'} onClick={() => void store.reopen()}>
                Make a change
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <Text as="p" weight="semibold">
                {approval ? (included === null ? `${count} approved` : `${count} of ${included} approved`) : included === null ? `${count} selected` : `${count} of ${included} included`}
              </Text>
              {included !== null ? <Progress value={count} max={included} aria-label="Photos selected" /> : null}
              <Text as="p" size="body-sm" tone={status.over ? 'alert' : 'ink2'}>
                {status.text}
              </Text>
            </div>
            <FormField label="A note for the studio (optional)" hint={`Up to ${NOTE_MAX} characters.`}>
              {(fieldIds) => <Textarea {...fieldIds} value={note} maxLength={NOTE_MAX} rows={3} onChange={(e) => setNote(e.target.value)} />}
            </FormField>
            <div>
              <Button variant="primary" size="lg" disabled={count === 0} loading={state.busy === 'submit'} onClick={() => void store.submit(note)}>
                {`Submit ${count} photo${count === 1 ? '' : 's'}`}
              </Button>
            </div>
          </>
        )}
        {state.message ? (
          <Text as="p" size="body-sm" tone="alert" role="alert">
            {state.message}
          </Text>
        ) : null}
      </div>

      {tabbed ? (
        <Tabs
          id={REVIEW_TABS_ID}
          aria-label={approval ? (lists.length > 0 ? 'Verdicts and lists' : 'Verdicts') : 'Favourites and lists'}
          variant="chip"
          value={current}
          onValueChange={setTab}
          items={[
            ...(approval
              ? [
                  { value: 'approved', label: 'Approved', count },
                  { value: 'rejected', label: 'Rejected', count: rejectedCount },
                  { value: 'undecided', label: 'Undecided', count: undecidedCount },
                ]
              : [{ value: 'selection', label: 'Favourites', count }]),
            ...listItems,
          ]}
        />
      ) : null}
      {list ? (
        <TabPanel id={REVIEW_TABS_ID} value={list.id} selected>
          <ListReview list={list} media={media} galleryId={galleryId} photoOf={photoOf} />
        </TabPanel>
      ) : approval ? (
        <TabPanel id={REVIEW_TABS_ID} value={verdictTab} selected>
          {shown.length === 0 ? (
            <Text as="p" tone="muted">
              {EMPTY_TAB[verdictTab]}
            </Text>
          ) : (
            <PhotoTiles ids={shown} photoOf={photoOf} media={media} galleryId={galleryId} label="Photo" action={(id, name) => <ApprovalButtons photoId={id} label={name} />} />
          )}
        </TabPanel>
      ) : (
        <TabPanelIf id={REVIEW_TABS_ID} value="selection" tabbed={tabbed}>
          {count === 0 ? (
            <Text as="p" tone="muted">
              No favourites yet. Tap the heart on a photo to add it.
            </Text>
          ) : (
            <PhotoTiles
              ids={ids}
              photoOf={photoOf}
              media={media}
              galleryId={galleryId}
              label="Selected photo"
              listLabel="Selected photos"
              action={
                submitted
                  ? undefined
                  : (id, name) => (
                      <Button variant="scrim" size="sm" pill aria-label={`Remove ${name.charAt(0).toLowerCase()}${name.slice(1)}`} onClick={() => remove(id)}>
                        Remove
                      </Button>
                    )
              }
            />
          )}
        </TabPanelIf>
      )}

      <ContinueLink />

      {removed ? (
        <div role="status" className="fixed inset-x-0 bottom-24 z-30 mx-auto flex w-fit items-center gap-3 rounded-full bg-scrim/90 px-4 py-2 text-scrim-ink sm:bottom-8">
          <span className="text-body-sm">Removed from your selection.</span>
          <Button variant="scrim" size="sm" pill onClick={undo}>
            Undo
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/** The selection's content: in its tab panel when the review has tabs (named lists, T7.11), else as it is. */
function TabPanelIf({ id, value, tabbed, children }: { id: string; value: string; tabbed: boolean; children: React.ReactNode }) {
  return tabbed ? (
    <TabPanel id={id} value={value} selected>
      {children}
    </TabPanel>
  ) : (
    <>{children}</>
  );
}

/** The review's square grid: each tile its thumbnail (or placeholder) and an action at the bottom right. */
function PhotoTiles({
  ids,
  photoOf,
  media,
  galleryId,
  label,
  listLabel,
  action,
}: {
  ids: readonly string[];
  photoOf: (id: string) => PhotoRef | null;
  media: MediaRoot;
  galleryId: string;
  label: string;
  listLabel?: string;
  action?: (id: string, name: string) => React.ReactNode;
}) {
  return (
    <ul aria-label={listLabel ?? `${label}s`} className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
      {ids.map((id, i) => {
        const photo = photoOf(id);
        const src = photo ? thumbUrl(media, galleryId, photo) : null;
        const name = `${label} ${i + 1}`;
        return (
          <li key={id} className="relative aspect-square overflow-hidden rounded-control bg-wash" style={photo ? { backgroundColor: photo.color } : undefined}>
            {src ? <img src={src} alt={name} loading="lazy" decoding="async" className="size-full object-cover" /> : <span className="sr-only">{name}</span>}
            {photo?.filename ? (
              <span className="pointer-events-none absolute inset-x-2 top-2 flex">
                <span className="truncate rounded-full bg-scrim/80 px-2 py-0.5 text-caption text-scrim-ink">{photo.filename}</span>
              </span>
            ) : null}
            {action ? <div className="absolute bottom-2 right-2">{action(id, name)}</div> : null}
          </li>
        );
      })}
    </ul>
  );
}
