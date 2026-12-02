'use client';

import { Button } from '@repo/ui/button';
import { Progress } from '@repo/ui/progress';
import { Text } from '@repo/ui/typography';

import { openSelection } from '../photoHash';
import { useProofing, useProofingStore } from './context';

/** "12 of 50 included", "12 favourites" (no number included, D7.21: then no bar). */
export function favouritesLabel(count: number, included: number | null): string {
  if (included === null) return `${count} favourite${count === 1 ? '' : 's'}`;
  return `${count} of ${included} included`;
}

/** Approval mode (D7.18): "12 of 50 approved · 3 rejected", "12 approved · 3 rejected". */
export function approvalLabel(approved: number, rejected: number, included: number | null): string {
  return `${included === null ? approved : `${approved} of ${included}`} approved · ${rejected} rejected`;
}

/** Who is choosing (D7.23: the name, else the email; nothing for an anonymous visitor). */
function who(me: { name: string | null; email: string | null } | null): string | null {
  return me?.name ?? me?.email ?? null;
}

/**
 * The favourites bar (plan p07 D7.20, the mockups' ClientGallery and Mobile): a banner under the header
 * from `sm` up ("Choose your favourites — 12 of 50 included", the `Progress`, *Review & submit*, who is
 * choosing with *Not you?*), and on phones a fixed bottom bar ("12 of 50" and *Review*) above the home
 * indicator. A preview of a draft shows a read-only note instead (D7.3). The store's message (a refused
 * change, changes not saved) shows here, with *Try again* when saving failed.
 */
export function FavouritesBar() {
  const store = useProofingStore();
  const state = useProofing();
  if (!store || !state) return null;
  const { proofing } = store;
  if (proofing.readOnly) {
    return (
      <div className="border-b border-line bg-wash px-4 py-3 text-center" role="note">
        <Text size="body-sm" tone="ink2">
          Preview: choosing favourites starts when the gallery is published.
        </Text>
      </div>
    );
  }
  const approval = store.verdictsShown;
  if (!store.heartsShown && !approval) return null;
  const count = state.favourites.size;
  const included = proofing.included;
  const submitted = store.locked;
  const name = who(state.me);
  const label = approval ? approvalLabel(count, state.rejected.size, included) : favouritesLabel(count, included);
  const title = submitted
    ? `Selection sent — ${label}`
    : approval
      ? `Approve or reject — ${label}`
      : included === null
        ? `Your favourites — ${label}`
        : `Choose your favourites — ${label}`;
  // Approval mode: the review also lists the undecided photos, so it opens before any verdict.
  const reviewClosed = count === 0 && !submitted && !approval;
  const progressLabel = approval ? 'Photos approved' : 'Favourites chosen';

  const message = state.message ? (
    <div className="flex items-center justify-center gap-3 px-4 py-2" role="status">
      <Text size="body-sm" tone={state.failed ? 'alert' : 'ink2'}>
        {state.message}
      </Text>
      {state.failed ? (
        <Button variant="secondary" size="sm" onClick={() => store.retry()}>
          Try again
        </Button>
      ) : (
        <Button variant="ghost" size="sm" onClick={() => store.dismissMessage()}>
          Dismiss
        </Button>
      )}
    </div>
  ) : null;

  return (
    <>
      <div className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur max-sm:hidden">
        <div className="mx-auto flex max-w-content items-center gap-6 px-8 py-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Text size="body-sm" weight="semibold">
              {title}
            </Text>
            {included !== null ? <Progress value={count} max={included} aria-label={progressLabel} className="max-w-md" /> : null}
          </div>
          {name ? (
            <Text size="body-sm" tone="muted" className="truncate">
              {`Choosing as ${name} · `}
              <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={() => void store.forget()}>
                Not you?
              </button>
            </Text>
          ) : null}
          <Button variant="primary" onClick={openSelection} disabled={reviewClosed}>
            {submitted ? 'View selection' : 'Review & submit'}
          </Button>
        </div>
        {message}
      </div>
      <div
        className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface sm:hidden"
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
      >
        {message}
        <div className="flex items-center gap-3 px-4 pt-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Text size="body-sm" weight="semibold">
              {approval ? (included === null ? `${count} approved` : `${count} of ${included} approved`) : included === null ? label : `${count} of ${included}`}
            </Text>
            {included !== null ? <Progress value={count} max={included} aria-label={progressLabel} /> : null}
          </div>
          <Button variant="primary" size="sm" onClick={openSelection} disabled={reviewClosed}>
            {submitted ? 'Selection' : 'Review'}
          </Button>
        </div>
      </div>
    </>
  );
}
