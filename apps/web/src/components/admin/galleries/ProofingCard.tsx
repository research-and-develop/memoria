'use client';

import { useEffect, useState } from 'react';

import { DateText } from '@repo/ui/date';
import { Pill } from '@repo/ui/layout';
import { Caption, Text } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';
import { SettingsCard } from '@/components/admin/settings/SettingsCard';
import type { ProofingOverview, ProofingVisitor } from '@/lib/proofing/admin';

import { adminFetch } from './adminFetch';

/** "12 of 50" with a number included, else "12 photos". */
export function selectedText(photos: number, included: number | null): string {
  if (included !== null) return `${photos} of ${included}`;
  return `${photos} ${photos === 1 ? 'photo' : 'photos'}`;
}

/**
 * The *Proofing* card (plan p07 D7.19) on the manager's Settings tab until Phase 8's *Selections* tab:
 * one row per visitor (≤ 200, newest first) with their label (name, else email, else *Guest N*:
 * D7.23), the selection against the number included, where it stands, and the client's note.
 * Reloaded with the manager (`version`).
 */
export function ProofingCard({ galleryId, version }: { galleryId: string; version: number }) {
  const [overview, setOverview] = useState<ProofingOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void adminFetch<ProofingOverview>(`/api/admin/galleries/${galleryId}/proofing`, { signal: controller.signal }).then((result) => {
      if (result.ok) {
        setOverview(result.data);
        setError(null);
      } else if (result.code !== 'ABORT_ERROR') {
        setError(result.error);
      }
    });
    return () => controller.abort();
  }, [galleryId, version]);

  const visitors = overview?.visitors ?? [];
  if (!overview && !error) return null;
  if (overview && !overview.on && visitors.length === 0) return null;

  return (
    <SettingsCard id="proofing-visitors" title="Proofing" description="Who is choosing, and what they sent you.">
      <FormNote message={error} />
      {overview && visitors.length === 0 ? <Caption>No one has opened the gallery to choose yet. Visitors appear here at their first heart.</Caption> : null}
      {visitors.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line">
          {visitors.map((v) => (
            <VisitorRow key={v.id} visitor={v} included={overview?.included ?? null} />
          ))}
        </ul>
      ) : null}
      {overview?.more ? <Caption>The 200 most recent visitors are shown.</Caption> : null}
    </SettingsCard>
  );
}

function VisitorRow({ visitor, included }: { visitor: ProofingVisitor; included: number | null }) {
  const over = included !== null && visitor.photos > included;
  return (
    <li className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <Text as="p" weight="semibold" className="min-w-0 break-words">
          {visitor.label}
        </Text>
        <Text as="p" size="body-sm" className={over ? 'tabular-nums text-alert' : 'tabular-nums'}>
          {selectedText(visitor.photos, included)}
          {over ? ` · ${visitor.photos - included} over` : ''}
        </Text>
      </div>
      {visitor.email ? <Caption className="break-all">{visitor.email}</Caption> : null}
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill visitor={visitor} />
      </div>
      {visitor.note ? (
        <Text as="p" size="body-sm" tone="ink2" className="whitespace-pre-line break-words">
          “{visitor.note}”
        </Text>
      ) : null}
    </li>
  );
}

function StatusPill({ visitor }: { visitor: ProofingVisitor }) {
  if (visitor.status === 'submitted') {
    return (
      <Pill tone="live" size="sm">
        {/* One span: the pill is a flex box, which drops the space between separate children. */}
        <span>
          Submitted{visitor.submittedAt ? <> <DateText value={visitor.submittedAt} style="dateTime" /></> : null}
        </span>
      </Pill>
    );
  }
  if (visitor.status === 'reopened') {
    return (
      <Pill tone="proofing" size="sm">
        Reopened
      </Pill>
    );
  }
  return (
    <Pill tone="neutral" size="sm">
      Choosing
    </Pill>
  );
}
