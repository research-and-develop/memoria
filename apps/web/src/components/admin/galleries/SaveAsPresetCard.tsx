'use client';

import { useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { useApi } from '@repo/ui/hooks/useApi';
import { FormField, Input } from '@repo/ui/input';

import { FormNote } from '@/components/admin/login/StepHeading';
import { SettingsCard } from '@/components/admin/settings/SettingsCard';
import { PRESET_NAME_MAX } from '@/lib/settings/presets';

/**
 * "Save as preset" in a gallery's Settings tab (plan p05 T5.10): the gallery's choices become a
 * studio preset for New gallery. The server reads them from the stored gallery; its password and
 * watermark image are never part of a preset (Phase 4 D4.19).
 */
export function SaveAsPresetCard({ galleryId }: { galleryId: string }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const save = useApi<{ id: string; name: string }>('/api/admin/presets', { method: 'POST' });

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(null);
    const result = await save.execute({ name, galleryId });
    if (result.error || !result.data) {
      if (result.error?.errorCode === 'ABORT_ERROR') return;
      const message = result.error?.details?.message;
      return setError(typeof message === 'string' ? message : 'Could not save the preset. Try again.');
    }
    setName('');
    setDone(`Saved “${result.data.name}”. It is offered in New gallery.`);
  };

  return (
    <SettingsCard
      id="save-preset"
      title="Save as preset"
      description="Start future galleries like this one: its purpose, access, sizes, watermarking, look, order and welcome note. Never its password."
    >
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end gap-3">
          <FormField label="Preset name" error={error} className="min-w-0 flex-1">
            {(ids) => <Input {...ids} value={name} maxLength={PRESET_NAME_MAX * 2} placeholder="e.g. Sofia weddings" onChange={(e) => setName(e.target.value)} />}
          </FormField>
          <Button type="submit" variant="secondary" loading={save.loading} disabled={!name.trim()}>
            Save as preset
          </Button>
        </div>
        <FormNote tone="info" message={done} />
      </form>
    </SettingsCard>
  );
}
