'use client';

import { useState } from 'react';

import { Button } from '@repo/ui/button';
import { Select } from '@repo/ui/input';
import { Text } from '@repo/ui/typography';

import { ConfirmDialog } from '@/components/admin/security/ConfirmDialog';

import { adminFetch } from './adminFetch';
import type { Placement } from './dropTarget';
import type { ManagerSet } from './SetsRail';

/**
 * The actions on the selected photos (plan p05 → Screens): move to another set, hide, show, set as
 * cover (exactly one), delete (after a confirm). ≤ 90 at a time, the API's limit. `moves` (T5.13, the
 * keyboard path of dragging; absent under a filter): *Earlier* / *Later* by one place, as a block,
 * *To start* / *To end*, each through `onPlace`.
 */
export function BulkBar({
  galleryId,
  selected,
  sets,
  currentSet,
  onDone,
  onError,
  moves,
  onPlace,
  replace,
}: {
  galleryId: string;
  selected: readonly string[];
  sets: readonly ManagerSet[];
  currentSet: string;
  onDone: () => void;
  onError: (message: string | null) => void;
  moves?: Record<'earlier' | 'later' | 'start' | 'end', Placement | null>;
  onPlace?: (placement: Placement) => Promise<void>;
  /** One selected photo's *Replace…* (plan p05 T5.12), from the manager. */
  replace?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Chosen, then applied with *Move*: on Windows ArrowDown on a closed select already changes it.
  const [target, setTarget] = useState('');
  const targets = sets.filter((s) => s.id !== currentSet);
  const tooMany = selected.length > 90;

  async function act(url: string, method: string, body: unknown) {
    setBusy(true);
    const result = await adminFetch(url, { method, body });
    setBusy(false);
    onError(result.ok ? null : result.error);
    if (result.ok) onDone();
    return result.ok;
  }
  const bulk = (body: Record<string, unknown>) => act(`/api/admin/galleries/${galleryId}/photos/bulk`, 'POST', { ids: selected, ...body });

  return (
    <div role="toolbar" aria-label="Selected photos" className="sticky bottom-4 z-10 flex flex-wrap items-center gap-2 rounded-panel bg-surface p-3 shadow-control ring-1 ring-line">
      <Text size="body-sm" weight="semibold" className="mr-2">
        {selected.length} selected{tooMany ? ' (90 at a time)' : ''}
      </Text>
      {targets.length > 0 ? (
        <span className="flex items-center gap-1">
          <Select aria-label="Move to set" value={target} disabled={tooMany} onChange={(e) => setTarget(e.target.value)} className="w-auto">
            <option value="">Move to…</option>
            {targets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Button variant="secondary" size="sm" disabled={busy || tooMany || !target} onClick={() => void bulk({ action: 'move', setId: target })}>
            Move
          </Button>
        </span>
      ) : null}
      {moves && onPlace ? (
        <span role="group" aria-label="Order" className="flex flex-wrap items-center gap-1">
          {(
            [
              ['earlier', 'Earlier', 'Move one place earlier'],
              ['later', 'Later', 'Move one place later'],
              ['start', 'To start', 'Move to the start of the set'],
              ['end', 'To end', 'Move to the end of the set'],
            ] as const
          ).map(([key, label, title]) => {
            const placement = moves[key];
            return (
              <Button
                key={key}
                variant="secondary"
                size="sm"
                title={title}
                disabled={busy || tooMany || placement === null}
                onClick={async () => {
                  if (!placement) return;
                  setBusy(true);
                  await onPlace(placement);
                  setBusy(false);
                }}
              >
                {label}
              </Button>
            );
          })}
        </span>
      ) : null}
      <Button variant="secondary" size="sm" disabled={busy || tooMany} onClick={() => void bulk({ action: 'hide' })}>
        Hide
      </Button>
      <Button variant="secondary" size="sm" disabled={busy || tooMany} onClick={() => void bulk({ action: 'show' })}>
        Show
      </Button>
      <Button
        variant="secondary"
        size="sm"
        disabled={busy || selected.length !== 1}
        onClick={() => void act(`/api/admin/galleries/${galleryId}/cover`, 'PUT', { photoId: selected[0] })}
      >
        Set as cover
      </Button>
      {replace}
      <Button variant="danger" size="sm" disabled={busy || tooMany} onClick={() => setConfirmDelete(true)}>
        Delete
      </Button>
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${selected.length} ${selected.length === 1 ? 'photo' : 'photos'}?`}
        body="They disappear from the gallery at once; their files are removed shortly after. This cannot be undone."
        confirmLabel="Delete"
        busy={busy}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          if (await bulk({ action: 'delete' })) setConfirmDelete(false);
        }}
      />
    </div>
  );
}
