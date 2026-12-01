'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { Button } from '@repo/ui/button';

import { DownloadIcon } from '../icons';
import { useDownloadStore, useDownloads } from './context';
import type { DownloadSize } from './store';

export const SIZE_LABELS: Record<DownloadSize, string> = { full: 'Original', web: 'Web size' };

/**
 * *Download* for one photo (plan p09 T9.3, D9.9): in the lightbox's header (`lightbox`: a size menu
 * when both sizes are allowed, open question 3) or on a grid tile (`tile`: an icon, the default size).
 * Over a photo: the `scrim` variant (the gallery's rule). While the photo is fetched the button spins; on
 * a phone that can share files it then becomes *Save to Photos* (the second tap opens the share sheet).
 * Nothing renders when the gallery offers no download.
 */
export function PhotoDownload({ photoId, label, variant }: { photoId: string; label: string; variant: 'lightbox' | 'tile' }) {
  const store = useDownloadStore();
  const state = useDownloads();
  const [menu, setMenu] = useState(false);
  const menuId = useId();
  const wrap = useRef<HTMLDivElement>(null);

  // While the menu is open, Escape closes the menu only, not the lightbox around it: the key is taken
  // first (capture) and cancelled, and the enclosing dialog's `cancel` is refused as well.
  useEffect(() => {
    if (!menu) return;
    const dialog = wrap.current?.closest('dialog') ?? null;
    const onMouse = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setMenu(false);
    };
    const onCancel = (e: Event) => {
      e.preventDefault();
      setMenu(false);
    };
    document.addEventListener('mousedown', onMouse);
    document.addEventListener('keydown', onKey, true);
    dialog?.addEventListener('cancel', onCancel);
    return () => {
      document.removeEventListener('mousedown', onMouse);
      document.removeEventListener('keydown', onKey, true);
      dialog?.removeEventListener('cancel', onCancel);
    };
  }, [menu]);

  if (!store || !state) return null;
  const mine = state.single?.photoId === photoId ? state.single : null;
  const busy = state.single !== null && !mine;
  const name = `Download ${label.charAt(0).toLowerCase()}${label.slice(1)}`;

  if (mine?.status === 'share') {
    return (
      <Button variant="scrim" size="sm" pill onClick={() => void store.sharePhoto()}>
        Save to Photos
      </Button>
    );
  }

  const start = (size: DownloadSize) => {
    setMenu(false);
    void store.downloadPhoto(photoId, size);
  };

  if (variant === 'tile') {
    return (
      <Button
        variant="scrim"
        size="icon"
        pill
        aria-label={name}
        loading={mine?.status === 'working'}
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation();
          start(store.defaultSize);
        }}
      >
        {mine ? null : <DownloadIcon />}
      </Button>
    );
  }

  const sizes = store.sizes;
  if (sizes.length < 2) {
    return (
      <Button variant="scrim" size="sm" pill loading={mine?.status === 'working'} disabled={busy} aria-label={name} onClick={() => start(sizes[0] ?? 'web')}>
        <DownloadIcon className="size-4" />
        <span className="max-sm:sr-only">Download</span>
      </Button>
    );
  }
  return (
    <div ref={wrap} className="relative">
      <Button
        variant="scrim"
        size="sm"
        pill
        loading={mine?.status === 'working'}
        disabled={busy}
        aria-label={name}
        aria-haspopup="menu"
        aria-expanded={menu}
        aria-controls={menuId}
        onClick={() => setMenu((open) => !open)}
      >
        <DownloadIcon className="size-4" />
        <span className="max-sm:sr-only">Download</span>
      </Button>
      {menu ? (
        <div id={menuId} role="menu" aria-label="Size" className="absolute right-0 top-full z-10 mt-2 flex min-w-40 flex-col rounded-card border border-line bg-surface p-1 shadow-control">
          {(['full', 'web'] as const).map((size) => (
            <button
              key={size}
              type="button"
              role="menuitem"
              className="rounded-control px-3 py-2 text-left text-ink hover:bg-wash focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus coarse:min-h-11"
              onClick={() => start(size)}
            >
              {SIZE_LABELS[size]}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
