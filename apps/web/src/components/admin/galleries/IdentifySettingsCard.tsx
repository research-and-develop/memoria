'use client';

import { useState } from 'react';

import { Button } from '@repo/ui/button';

import { SettingsCard } from '@/components/admin/settings/SettingsCard';
import type { VisitorIdentify } from '@/lib/galleries/gallerySettings';

import { adminFetch } from './adminFetch';
import { IdentifyField } from './DownloadsFields';

/**
 * The manager's *Visitors* card (plan p07 D7.23, p09 D9.4): what a visitor is asked before their first
 * favourite or download, one setting for both. Shown while either is on (as saved).
 */
export function IdentifySettingsCard({ galleryId, saved, onChanged }: { galleryId: string; saved: VisitorIdentify; onChanged: () => void }) {
  const [value, setValue] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    const result = await adminFetch(`/api/admin/galleries/${galleryId}`, { method: 'PATCH', body: { identify: value } });
    setBusy(false);
    setError(result.ok ? null : result.error);
    if (result.ok) onChanged();
  }

  return (
    <SettingsCard id="visitors" title="Visitors" description="Asked once per device, before a visitor’s first favourite or download.">
      <IdentifyField value={value} onChange={setValue} error={error} disabled={busy} />
      <div className="flex flex-wrap justify-end gap-2">
        {value !== saved ? (
          <Button variant="ghost" onClick={() => setValue(saved)} disabled={busy}>
            Undo changes
          </Button>
        ) : null}
        <Button onClick={() => void save()} loading={busy} disabled={value === saved}>
          Save
        </Button>
      </div>
    </SettingsCard>
  );
}
