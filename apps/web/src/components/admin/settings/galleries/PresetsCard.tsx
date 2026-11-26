'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { useApi } from '@repo/ui/hooks/useApi';
import { FormField, Input } from '@repo/ui/input';
import { Caption, Text } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';
import { PRESET_NAME_MAX, presetSummary, type PresetSettings } from '@/lib/settings/presets';

import { SettingsCard } from '../SettingsCard';

export type PresetView = { id: string; name: string; builtin: boolean; settings: PresetSettings };

type ApiError = { errorCode?: string; details?: { message?: unknown } } | null;
const messageOf = (error: ApiError, fallback: string) => (typeof error?.details?.message === 'string' ? error.details.message : fallback);

/**
 * Settings → Galleries → Presets (plan p04 T4.9, D4.19): the built-ins (shipped with the app, not
 * editable here) and the studio's own (rename, delete), and "Save as a preset" from the defaults on this
 * screen. Choosing a preset in New gallery is Phase 5's (T5.10).
 */
export function PresetsCard({ presets, current }: { presets: PresetView[]; current: PresetSettings }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const create = useApi<PresetView>('/api/admin/presets', { method: 'POST' });

  const onCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(null);
    const result = await create.execute({ name, settings: current });
    if (result.error || !result.data) {
      if (result.error?.errorCode === 'ABORT_ERROR') return;
      return setError(messageOf(result.error, 'Could not save the preset. Try again.'));
    }
    setName('');
    setDone(`Saved “${result.data.name}”.`);
    router.refresh();
  };

  return (
    <SettingsCard
      id="presets"
      title="Presets"
      description="Named starting points for New gallery. A preset sets only what it is about; the rest comes from your defaults above."
    >
      <ul className="flex flex-col divide-y divide-line">
        {presets.map((preset) => (
          <PresetItem key={preset.id} preset={preset} />
        ))}
      </ul>
      <form onSubmit={onCreate} noValidate className="flex flex-col gap-2 border-t border-line pt-4">
        <div className="flex flex-wrap items-end gap-3">
          <FormField label="Save these defaults as a preset" hint="Purpose, access, sizes and watermarking as set above." error={error} className="min-w-0 flex-1">
            {(ids) => <Input {...ids} value={name} maxLength={PRESET_NAME_MAX * 2} placeholder="e.g. Sofia weddings" onChange={(e) => setName(e.target.value)} />}
          </FormField>
          <Button type="submit" variant="secondary" loading={create.loading} disabled={!name.trim()}>
            Save as preset
          </Button>
        </div>
        <FormNote tone="info" message={done} />
      </form>
    </SettingsCard>
  );
}

/** One preset: built-ins are shown only; the studio's own can be renamed and deleted (its own `useApi`s). */
function PresetItem({ preset }: { preset: PresetView }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(preset.name);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rename = useApi<PresetView>(`/api/admin/presets/${preset.id}`, { method: 'PATCH' });
  const remove = useApi<{ id: string }>(`/api/admin/presets/${preset.id}`, { method: 'DELETE' });

  const onRename = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const result = await rename.execute({ name });
    if (result.error || !result.data) {
      if (result.error?.errorCode === 'ABORT_ERROR') return;
      return setError(messageOf(result.error, 'Could not rename. Try again.'));
    }
    setEditing(false);
    router.refresh();
  };

  const onDelete = async () => {
    if (!confirming) return setConfirming(true);
    const result = await remove.execute();
    if (result.error) {
      if (result.error.errorCode === 'ABORT_ERROR') return;
      setConfirming(false);
      return setError(messageOf(result.error, 'Could not delete. Try again.'));
    }
    router.refresh();
  };

  return (
    <li className="flex flex-col gap-2 py-3">
      {editing ? (
        <form onSubmit={onRename} noValidate className="flex flex-wrap items-end gap-3">
          <FormField label="Name" error={error} className="min-w-0 flex-1">
            {(ids) => <Input {...ids} value={name} maxLength={PRESET_NAME_MAX * 2} onChange={(e) => setName(e.target.value)} autoFocus />}
          </FormField>
          <Button type="submit" size="sm" loading={rename.loading}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => (setEditing(false), setName(preset.name), setError(null))}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <Text weight="semibold" className="break-words">
              {preset.name}
              {preset.builtin ? <span className="ml-2 rounded-full bg-wash px-2 py-0.5 text-caption font-medium text-ink-muted">Built-in</span> : null}
            </Text>
            <Caption>{presetSummary(preset.settings)}</Caption>
          </div>
          {preset.builtin ? null : (
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)} aria-label={`Rename ${preset.name}`}>
                Rename
              </Button>
              <Button type="button" size="sm" variant={confirming ? 'danger' : 'ghost'} loading={remove.loading} onClick={() => void onDelete()} aria-label={confirming ? `Confirm: delete ${preset.name}` : `Delete ${preset.name}`}>
                {confirming ? 'Delete for good' : 'Delete'}
              </Button>
            </div>
          )}
        </div>
      )}
      {!editing && error ? <FormNote message={error} /> : null}
    </li>
  );
}
