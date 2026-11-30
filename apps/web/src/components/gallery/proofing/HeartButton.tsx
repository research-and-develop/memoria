'use client';

import { twMerge } from '@repo/ui/cn';

import { HeartIcon } from '../icons';
import { useProofing, useProofingStore } from './context';

/**
 * The favourite heart (plan p07 D7.20): a toggle (`aria-pressed`), "Favourite photo N". Over a grid
 * tile it is a scrim pill (the gallery's rule: `scrim` with `scrim-ink`; pressed, the `accent` fill with
 * `inverse`); in the lightbox the same, larger. Locked (submitted) → disabled, and its title says how
 * to change it. Nothing renders when the gallery shows no hearts (proofing off, approval mode, a preview).
 */
export function HeartButton({ photoId, label, size = 'grid', className }: { photoId: string; label: string; size?: 'grid' | 'lightbox'; className?: string }) {
  const store = useProofingStore();
  const state = useProofing();
  if (!store || !state || !store.heartsShown) return null;
  const pressed = state.favourites.has(photoId);
  const locked = store.locked;
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={`Favourite ${label.charAt(0).toLowerCase()}${label.slice(1)}`}
      title={locked ? 'Your selection is submitted. Make a change to edit it.' : undefined}
      disabled={locked}
      onClick={(e) => {
        e.stopPropagation();
        store.toggleHeart(photoId);
      }}
      className={twMerge(
        'relative inline-flex items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-60',
        // 44 px on a coarse pointer (AGENTS.md → Touch).
        size === 'grid' ? "size-9 coarse:before:absolute coarse:before:-inset-1 coarse:before:content-['']" : 'size-11',
        pressed ? 'bg-accent text-inverse' : 'bg-scrim/80 text-scrim-ink hover:bg-scrim',
        className,
      )}
    >
      <HeartIcon filled={pressed} className={size === 'grid' ? 'size-5' : 'size-6'} />
    </button>
  );
}
