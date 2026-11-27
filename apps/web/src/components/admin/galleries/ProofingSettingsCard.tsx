'use client';

import { useState } from 'react';

import { Button } from '@repo/ui/button';

import { FormNote } from '@/components/admin/login/StepHeading';
import { SettingsCard } from '@/components/admin/settings/SettingsCard';

import { adminFetch } from './adminFetch';
import { ProofingFields } from './ProofingFields';
import { proofingBody, type ProofingValue } from './proofingValue';

/**
 * The manager's *Client proofing* card (plan p07 T7.8): New gallery's proofing fields, saved together
 * (PATCH `{ proofing, identify }`, merged into the settings; the content version moves, so the
 * client's cached photos pick up filenames).
 */
export function ProofingSettingsCard({
  galleryId,
  purpose,
  saved,
  onChanged,
}: {
  galleryId: string;
  purpose: 'selection' | 'sharing';
  saved: ProofingValue;
  onChanged: () => void;
}) {
  const [value, setValue] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const changed = JSON.stringify(value) !== JSON.stringify(saved);
  const errorFor = (field: string) => (error?.field === field ? error.message : null);

  async function save() {
    setBusy(true);
    const result = await adminFetch(`/api/admin/galleries/${galleryId}`, { method: 'PATCH', body: proofingBody(value) });
    setBusy(false);
    setError(result.ok ? null : { field: result.field, message: result.error });
    if (result.ok) onChanged();
  }

  return (
    <SettingsCard id="proofing" title="Client proofing" description="How your client chooses their favourites.">
      <ProofingFields value={value} purpose={purpose} onChange={setValue} errorFor={errorFor} disabled={busy} />
      <FormNote message={error && !['proofing.included', 'identify'].includes(error.field ?? '') ? error.message : null} />
      <div className="flex flex-wrap justify-end gap-2">
        {changed ? (
          <Button variant="ghost" onClick={() => setValue(saved)} disabled={busy}>
            Undo changes
          </Button>
        ) : null}
        <Button onClick={() => void save()} loading={busy} disabled={!changed}>
          Save
        </Button>
      </div>
    </SettingsCard>
  );
}
