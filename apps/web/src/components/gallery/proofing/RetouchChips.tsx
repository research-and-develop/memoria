'use client';

import { useId } from 'react';

import { Chip } from '@repo/ui/chip';
import { Caption, Text } from '@repo/ui/typography';

import { RETOUCH_KINDS } from '@/lib/proofing/retouch';

import { useProofing, useProofingStore } from './context';
import { retouchKey } from './store';

/**
 * *Ask for a retouch* (plan p07 T7.10, D7.15): the registry's kinds as toggle chips for the photo shown,
 * in the lightbox's panel. Each press is a proof op (batched with the hearts). They lock with a
 * submitted selection, like the hearts; someone not yet identified is asked first. Hidden when the
 * gallery's *Retouch requests* switch is off or in a preview.
 */
export function RetouchChips({ photoId }: { photoId: string }) {
  const store = useProofingStore();
  const state = useProofing();
  const headingId = useId();
  if (!store || !state || !store.retouchShown) return null;
  const locked = store.locked;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <Text as="h3" size="body-sm" weight="semibold" id={headingId}>
        Ask for a retouch
      </Text>
      <div className="flex flex-wrap gap-2">
        {RETOUCH_KINDS.map((kind) => (
          <Chip key={kind.id} selected={state.retouch.has(retouchKey(photoId, kind.id))} disabled={locked} onClick={() => store.toggleRetouch(photoId, kind.id)}>
            {kind.label}
          </Chip>
        ))}
      </div>
      {locked ? <Caption>Your selection is submitted. Choose Make a change to edit it.</Caption> : null}
    </section>
  );
}
