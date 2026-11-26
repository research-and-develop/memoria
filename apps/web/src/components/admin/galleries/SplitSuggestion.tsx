'use client';

import { useEffect, useMemo, useState } from 'react';

import { formatDateIn } from '@repo/core/dates';
import { Button } from '@repo/ui/button';
import { useDateZone } from '@repo/ui/date';
import { useApi } from '@repo/ui/hooks/useApi';
import { FormField, Input, Select } from '@repo/ui/input';
import { Caption, Text } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';
import { SET_NAME_MAX } from '@/lib/galleries/parseManagerInput';
import { isSplitWorthwhile, splitByGaps, SPLIT_GAP_DEFAULT_MINUTES, type GapGroup } from '@/lib/galleries/splitByGaps';

const GAPS = [15, 30, 45, 60, 90, 120, 180, 240] as const;

type Times = { keys: string[]; count: number; maxTakenKey: string; tooMany: boolean };

/**
 * The auto-split suggestion (plan p05 T5.11, Open question 14): after a drop without folders into a set
 * that was empty, the set's photos grouped by capture-time gaps. Shown only when the photos fall into
 * 2–12 groups of at least 5; the photographer sets the gap, edits the new sets' names and confirms.
 * The first group stays in the set; photos without a capture time stay too. One request splits it all
 * (`POST …/sets/split`), or nothing.
 */
export function SplitSuggestion({ galleryId, setId, setName, onDone, onDismiss }: { galleryId: string; setId: string; setName: string; onDone: () => void; onDismiss: () => void }) {
  const zone = useDateZone();
  const [times, setTimes] = useState<Times | null>(null);
  const [gap, setGap] = useState<number>(SPLIT_GAP_DEFAULT_MINUTES);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const load = useApi<Times>(`/api/admin/galleries/${galleryId}/sets/${setId}/capture-times`);
  const split = useApi<{ sets: { id: string; name: string }[] }>(`/api/admin/galleries/${galleryId}/sets/split`, { method: 'POST' });
  const { execute: loadTimes } = load;

  useEffect(() => {
    void loadTimes().then((result) => {
      if (result.data) setTimes(result.data);
    });
  }, [loadTimes]);

  const photos = useMemo(() => (times ? times.keys.map((k) => ({ takenAt: k === '~' ? null : k })) : []), [times]);
  const groups = useMemo(() => splitByGaps(photos, gap), [photos, gap]);
  // Offered or not is decided once, at the default gap: after that the card stays, so a gap that
  // joins everything can be changed back (the card never vanishes under the photographer's hand).
  const offered = useMemo(() => isSplitWorthwhile(splitByGaps(photos, SPLIT_GAP_DEFAULT_MINUTES)), [photos]);
  if (!times || times.tooMany || !offered) return null;
  const worthwhile = isSplitWorthwhile(groups);

  // Camera time is local and zoneless: read it as UTC so it is shown as written.
  const asWritten = { locale: zone.locale, timeZone: 'UTC' };
  const span = (g: GapGroup) => {
    const sameDay = g.from.slice(0, 10) === g.to.slice(0, 10);
    const start = formatDateIn(`${g.from}Z`, sameDay ? 'time' : 'dayTime', asWritten);
    const end = formatDateIn(`${g.to}Z`, sameDay ? 'time' : 'dayTime', asWritten);
    return `${start}–${end}`;
  };
  const nameOf = (g: GapGroup) => names[g.from] ?? span(g);
  const later = groups.slice(1);

  const confirm = async () => {
    setError(null);
    const result = await split.execute({
      sourceSetId: setId,
      expect: { count: times.count, maxTakenKey: times.maxTakenKey },
      groups: later.map((g) => ({ name: nameOf(g), from: g.from })),
    });
    if (result.error || !result.data) {
      if (result.error?.errorCode === 'ABORT_ERROR') return;
      const message = result.error?.details?.message;
      return setError(typeof message === 'string' ? message : 'The set could not be split. Try again.');
    }
    onDone();
  };

  return (
    <section aria-labelledby={`split-${setId}`} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
      <Text as="h3" id={`split-${setId}`} weight="semibold">
        These photos were taken in parts. Split them into sets?
      </Text>
      <Caption>
        A part starts after a pause of at least the gap below. The first part stays in “{setName}”
        {times.keys.includes('~') ? ', with the photos that have no capture time' : ''}.
      </Caption>
      <FormField label="Gap between parts" className="max-w-56">
        {(ids) => (
          <Select {...ids} value={gap} onChange={(e) => setGap(Number(e.target.value))}>
            {GAPS.map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours`}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {worthwhile ? null : (
        <Caption role="status">At this gap the photos make {groups.length === 1 ? 'one part' : 'parts too small to split'}. Choose a shorter gap.</Caption>
      )}
      <ol className={`flex flex-col gap-2 ${worthwhile ? '' : 'hidden'}`}>
        <li>
          <Text size="body-sm">
            {setName}: {groups[0]!.count} photos, {span(groups[0]!)}
          </Text>
        </li>
        {later.map((g) => (
          <li key={g.from}>
            <FormField label={`New set: ${g.count} photos, ${span(g)}`} className="max-w-md">
              {(ids) => <Input {...ids} value={nameOf(g)} maxLength={SET_NAME_MAX} onChange={(e) => setNames((n) => ({ ...n, [g.from]: e.target.value }))} />}
            </FormField>
          </li>
        ))}
      </ol>
      <FormNote message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" loading={split.loading} disabled={!worthwhile} onClick={() => void confirm()}>
          {worthwhile ? `Split into ${groups.length} sets` : 'Split'}
        </Button>
        <Button type="button" variant="ghost" onClick={onDismiss}>
          Keep as one set
        </Button>
      </div>
    </section>
  );
}
