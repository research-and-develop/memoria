'use client';

import { useState } from 'react';

import { RadioCards } from '@repo/ui/radioCards';

import { FormNote } from '@/components/admin/login/StepHeading';
import { SettingsCard } from '@/components/admin/settings/SettingsCard';

import { adminFetch } from './adminFetch';
import { DELIVERY } from './choices';

/**
 * The gallery's image delivery in the manager's Settings tab (plan p06 D6.22): changeable only until the
 * first photo is uploaded, since a gallery's photos are stored for its choice (D6.21). `locked` is the
 * screen's knowledge (photos or unfinished uploads); the server's guard is the rule (409
 * `DELIVERY_LOCKED`, shown here).
 */
export function DeliveryCard({
  galleryId,
  delivery,
  locked,
  onChanged,
}: {
  galleryId: string;
  delivery: 'public' | 'protected';
  locked: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(next: 'public' | 'protected') {
    setBusy(true);
    const result = await adminFetch(`/api/admin/galleries/${galleryId}`, { method: 'PATCH', body: { delivery: next } });
    setBusy(false);
    setError(result.ok ? null : result.error);
    if (result.ok) onChanged();
  }

  return (
    <SettingsCard
      id="delivery"
      title="Image delivery"
      description={
        locked ? 'Fixed: this gallery has photos, and they are stored for this choice.' : 'You can change this until the first photo is uploaded.'
      }
    >
      <RadioCards name="delivery" value={delivery} options={DELIVERY} onChange={(next) => void change(next)} disabled={locked || busy} aria-label="Image delivery" />
      <FormNote message={error} />
    </SettingsCard>
  );
}
