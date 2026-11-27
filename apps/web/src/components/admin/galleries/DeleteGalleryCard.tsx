'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { Dialog } from '@repo/ui/dialog';
import { FormField, Input } from '@repo/ui/input';
import { Heading, Text } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';
import { SettingsCard } from '@/components/admin/settings/SettingsCard';
import { browserHashCache } from '@/lib/images/hashCache';

import { adminFetch } from './adminFetch';

/** "2 submitted selections are deleted with it." (the count is capped at 999 + 1: SUBMITTED_COUNT_CAP). */
export function selectionsWarning(n: number): string {
  if (n > 999) return 'More than 999 submitted selections are deleted with it.';
  return n === 1 ? 'Its submitted selection is deleted with it.' : `${n} submitted selections are deleted with it.`;
}

/**
 * Delete (plan p05 → Screens, D5.17): a danger card; the dialog asks for the gallery's title. The
 * gallery leaves the lists and its client link at once and can be restored from *Deleted* for 7 days.
 * Submitted client selections go with it (plan p07 D7.19): the card and the dialog say how many.
 */
export function DeleteGalleryCard({ galleryId, title, submittedSelections = 0 }: { galleryId: string; title: string; submittedSelections?: number }) {
  const router = useRouter();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim() === title.trim();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!matches) return;
    setBusy(true);
    const result = await adminFetch(`/api/admin/galleries/${galleryId}`, { method: 'DELETE' });
    setBusy(false);
    setError(result.ok ? null : result.error);
    if (result.ok) {
      void browserHashCache().forgetGallery(galleryId); // T5.13: best effort, never throws
      router.push('/admin/galleries');
    }
  }

  return (
    <SettingsCard id="delete" title="Delete gallery" description="It disappears for your client at once. You can restore it from Deleted for 7 days; then it and its photos are removed for good.">
      {submittedSelections > 0 ? (
        <Text as="p" size="body-sm" className="text-alert">
          {selectionsWarning(submittedSelections)}
        </Text>
      ) : null}
      <div>
        <Button variant="danger" onClick={() => setOpen(true)}>
          Delete gallery
        </Button>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} aria-labelledby={titleId}>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
          <Heading level={2} size="title" id={titleId}>
            Delete this gallery?
          </Heading>
          {submittedSelections > 0 ? (
            <Text as="p" size="body-sm" className="text-alert">
              {selectionsWarning(submittedSelections)}
            </Text>
          ) : null}
          <Text as="p" size="body-sm" tone="ink2">
            Type the gallery’s title to confirm: <strong>{title}</strong>
          </Text>
          <FormNote message={error} />
          <FormField label="Gallery title">
            {(ids) => <Input {...ids} value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />}
          </FormField>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busy} disabled={!matches}>
              Delete
            </Button>
          </div>
        </form>
      </Dialog>
    </SettingsCard>
  );
}
