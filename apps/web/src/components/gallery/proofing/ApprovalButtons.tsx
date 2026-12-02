'use client';

import { twMerge } from '@repo/ui/cn';

import type { Verdict } from '@/lib/edge/gallery/proofOps';

import { CheckIcon, CloseIcon } from '../icons';
import { useProofing, useProofingStore } from './context';

/**
 * *Approve* and *Reject* (plan p07 D7.18), in place of the heart in approval mode: two toggles
 * (`aria-pressed`), "Approve photo N" and "Reject photo N". Pressing the pressed one clears the verdict.
 * Over a photo: the `scrim` pill (the gallery's rule); approved is the `accent` fill with `inverse`,
 * rejected the solid scrim with a ring. Locked (submitted) → disabled, as the heart. Nothing renders
 * outside approval mode or in a preview.
 */
export function ApprovalButtons({ photoId, label, size = 'grid', className }: { photoId: string; label: string; size?: 'grid' | 'lightbox'; className?: string }) {
  const store = useProofingStore();
  const state = useProofing();
  if (!store || !state || !store.verdictsShown) return null;
  const verdict: Verdict = state.favourites.has(photoId) ? 'approve' : state.rejected.has(photoId) ? 'reject' : 'none';
  const locked = store.locked;
  const name = `${label.charAt(0).toLowerCase()}${label.slice(1)}`;
  const box = size === 'grid' ? "size-9 coarse:before:absolute coarse:before:-inset-1 coarse:before:content-['']" : 'size-11';
  const icon = size === 'grid' ? 'size-5' : 'size-6';
  const base =
    'relative inline-flex items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-60';
  const title = locked ? 'Your selection is submitted. Make a change to edit it.' : undefined;
  const press = (value: Exclude<Verdict, 'none'>) => (e: React.MouseEvent) => {
    e.stopPropagation();
    store.setVerdict(photoId, verdict === value ? 'none' : value);
  };

  return (
    <div role="group" aria-label={`Verdict for ${name}`} className={twMerge('flex items-center gap-2', className)}>
      <button
        type="button"
        aria-pressed={verdict === 'approve'}
        aria-label={`Approve ${name}`}
        title={title}
        disabled={locked}
        onClick={press('approve')}
        className={twMerge(base, box, verdict === 'approve' ? 'bg-accent text-inverse' : 'bg-scrim/80 text-scrim-ink hover:bg-scrim')}
      >
        <CheckIcon className={icon} />
      </button>
      <button
        type="button"
        aria-pressed={verdict === 'reject'}
        aria-label={`Reject ${name}`}
        title={title}
        disabled={locked}
        onClick={press('reject')}
        className={twMerge(base, box, verdict === 'reject' ? 'bg-scrim text-scrim-ink ring-2 ring-scrim-ink' : 'bg-scrim/80 text-scrim-ink hover:bg-scrim')}
      >
        <CloseIcon className={icon} />
      </button>
    </div>
  );
}
