'use client';

import { Tabs } from '@repo/ui/tabs';

import type { ViewSet } from '@/lib/edge/gallery/view';

import { useMediaQuery } from './hooks';

export const SETS_ID = 'sets';

/**
 * The sets of a gallery (plan p06 T6.5): line tabs from 640 px, chips (that scroll sideways) on a
 * phone, each with its photo count. Manual activation: a set's first view costs a fetch, so the
 * arrow keys move and Enter selects. Only when there is more than one set.
 */
export function SetNav({ sets, value, onChange }: { sets: readonly ViewSet[]; value: string; onChange: (id: string) => void }) {
  const wide = useMediaQuery('(min-width: 640px)');
  if (sets.length < 2) return null;
  return (
    <div className="mx-auto max-w-content px-4 pb-2 sm:px-8 sm:pb-0">
      <Tabs
        id={SETS_ID}
        aria-label="Sets"
        variant={wide ? 'line' : 'chip'}
        activation="manual"
        items={sets.map((s) => ({ value: s.id, label: s.name, count: s.count }))}
        value={value}
        onValueChange={onChange}
        className={wide ? 'border-b-0' : undefined}
      />
    </div>
  );
}
