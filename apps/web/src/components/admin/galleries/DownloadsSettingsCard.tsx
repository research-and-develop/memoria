'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { Toggle } from '@repo/ui/toggle';
import { Mono, Text } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';
import { SettingsCard } from '@/components/admin/settings/SettingsCard';
import { generatePin } from '@/lib/downloads/pin';
import { downloadMode, type DownloadMode } from '@/lib/galleries/gallerySettings';
import type { Purpose } from '@/lib/settings/parseGalleryDefaultsInput';

import { adminFetch } from './adminFetch';
import { DownloadModeField, PinField } from './DownloadsFields';

/**
 * The manager's *Downloads* card (plan p09 D9.11): the mode, saved with PATCH `{ downloads }` (null
 * stays "by purpose" until changed), and the PIN through its own route (`download-pin`: shown, set,
 * changed, removed; each change ends the old PIN's 30-day cookies).
 */
export function DownloadsSettingsCard({
  galleryId,
  purpose,
  saved,
  hasPin,
  onChanged,
}: {
  galleryId: string;
  purpose: Purpose;
  saved: DownloadMode | null;
  hasPin: boolean;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = mode !== saved;
  const inForce = downloadMode({ downloads: { mode } }, purpose);

  async function save() {
    setBusy(true);
    const result = await adminFetch(`/api/admin/galleries/${galleryId}`, { method: 'PATCH', body: { downloads: { mode } } });
    setBusy(false);
    setError(result.ok ? null : result.error);
    if (result.ok) onChanged();
  }

  return (
    <SettingsCard id="downloads" title="Downloads" description="What your client can save from the gallery.">
      <DownloadModeField mode={mode} byPurpose={downloadMode({ downloads: { mode: null } }, purpose)} purpose={purpose} onChange={setMode} error={error} disabled={busy} />
      <div className="flex flex-wrap justify-end gap-2">
        {changed ? (
          <Button variant="ghost" onClick={() => setMode(saved)} disabled={busy}>
            Undo changes
          </Button>
        ) : null}
        <Button onClick={() => void save()} loading={busy} disabled={!changed}>
          Save
        </Button>
      </div>
      {inForce !== 'off' || hasPin ? <PinControls galleryId={galleryId} hasPin={hasPin} onChanged={onChanged} /> : null}
    </SettingsCard>
  );
}

/** The PIN as saved, with *Change* and *Remove*; or the switch that starts one. */
function PinControls({ galleryId, hasPin, onChanged }: { galleryId: string; hasPin: boolean; onChanged: () => void }) {
  const [pin, setPin] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/admin/galleries/${galleryId}/download-pin`;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!hasPin) return setPin(null);
      const result = await adminFetch<{ pin: string | null }>(url, { signal });
      if (signal?.aborted) return;
      if (result.ok) setPin(result.data.pin);
      else setError(result.error);
    },
    [hasPin, url],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function send(method: 'PUT' | 'DELETE', body?: { pin: string }) {
    setBusy(true);
    const result = await adminFetch<{ pin: string | null }>(url, { method, body });
    setBusy(false);
    setError(result.ok ? null : result.error);
    if (!result.ok) return;
    setPin(result.data.pin);
    setDraft(null);
    onChanged();
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (draft === null) return;
    if (draft.length !== 4) return setError('Enter four digits, or press Generate.');
    void send('PUT', { pin: draft });
  };

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4">
      {draft === null ? (
        hasPin ? (
          <>
            <Text size="body-sm" weight="semibold">
              Downloads ask for a PIN
            </Text>
            {pin ? (
              <Mono size="body-sm" aria-label={`The PIN is ${pin.split('').join(' ')}`}>
                {pin}
              </Mono>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => setDraft(generatePin())} disabled={busy}>
                Change
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void send('DELETE')} loading={busy}>
                Remove the PIN
              </Button>
            </div>
            <FormNote message={error} />
          </>
        ) : (
          <Toggle
            checked={false}
            onCheckedChange={(on) => (on ? setDraft(generatePin()) : undefined)}
            label="Protect downloads with a 4-digit PIN"
            description="Guests can still look; only people with the PIN can download."
          />
        )
      ) : (
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          <PinField value={draft} onChange={setDraft} label={hasPin ? 'New PIN' : 'Download PIN'} error={error} disabled={busy} />
          {hasPin ? <Text size="body-sm">Visitors who used the old PIN are asked again.</Text> : null}
          <div className="flex gap-2">
            <Button type="submit" size="sm" loading={busy}>
              Save PIN
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(null);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
