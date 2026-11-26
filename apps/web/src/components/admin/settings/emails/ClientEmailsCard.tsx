'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { useApi } from '@repo/ui/hooks/useApi';
import { FormField, Input, Textarea } from '@repo/ui/input';
import { Caption, Mono, Text } from '@repo/ui/typography';

import { FormNote } from '@/components/admin/login/StepHeading';
import type { RenderedEmail } from '@/lib/email/types';
import { EMAIL_TEXT_LIMITS, type ClientEmailText, type EmailTextField, type EmailTexts } from '@/lib/settings/parseEmailTexts';

import { SettingsCard } from '../SettingsCard';

const FIELDS: { field: EmailTextField; label: string; hint: string; rows?: number }[] = [
  { field: 'subject', label: 'Subject', hint: 'One line. {gallery} and {studio} work here; the client’s name never goes in a subject.' },
  { field: 'intro', label: 'Message', hint: 'A blank line starts a new paragraph. The gallery’s password, when you send it, follows on its own line.', rows: 5 },
  { field: 'signOff', label: 'Sign-off', hint: 'Your name or the studio’s, on its own lines.', rows: 2 },
];

/**
 * Settings → Emails → Client emails (plan p04 T4.10): the words of the "your photos are ready" email
 * (`gallery.ready`). Empty fields keep the built-in words, shown as placeholders. The preview is
 * rendered by the server with the same template the relay sends, from the words as typed (debounced),
 * in a sandboxed frame: what you see is what your client gets.
 */
export function ClientEmailsCard({ initial, defaults }: { initial: EmailTexts; defaults: Record<EmailTextField, string> }) {
  const router = useRouter();
  const [text, setText] = useState<ClientEmailText>(initial['gallery.ready']);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [preview, setPreview] = useState<RenderedEmail | null>(null);
  const save = useApi<EmailTexts>('/api/admin/settings/email-texts', { method: 'PATCH' });
  const render = useApi<RenderedEmail>('/api/admin/settings/email-texts/preview', { method: 'POST' });
  const { execute: renderPreview } = render;

  const body = (t: ClientEmailText): EmailTexts => ({ 'gallery.ready': t });

  // The preview follows the words, 400 ms after the last keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      void renderPreview(body(text)).then((result) => {
        if (result.data) setPreview(result.data);
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [text, renderPreview]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(null);
    const result = await save.execute(body(text));
    if (result.error || !result.data) {
      if (result.error?.errorCode === 'ABORT_ERROR') return;
      const details = result.error?.details;
      setError({
        field: typeof details?.field === 'string' ? details.field : undefined,
        message: typeof details?.message === 'string' ? details.message : 'Could not save. Try again.',
      });
      return;
    }
    setText(result.data['gallery.ready']);
    setDone('Saved. The next “photos are ready” email uses these words.');
    router.refresh();
  };

  return (
    <SettingsCard
      id="client-emails"
      title="Client emails"
      description="The words of the email that tells a client their photos are ready. Leave a field empty for the built-in words."
    >
      <form onSubmit={onSubmit} noValidate className="grid gap-6 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <Caption>
            Placeholders: <Mono size="caption">{'{client}'}</Mono> the client’s name, <Mono size="caption">{'{gallery}'}</Mono> the gallery’s title,{' '}
            <Mono size="caption">{'{studio}'}</Mono> your studio’s name.
          </Caption>
          {FIELDS.map(({ field, label, hint, rows }) => {
            const fieldError = error?.field === `gallery.ready.${field}` ? error.message : null;
            const set = (value: string) => {
              setText((t) => ({ ...t, [field]: value === '' ? null : value }));
              setDone(null);
            };
            return (
              <FormField key={field} label={label} hint={hint} error={fieldError}>
                {(ids) =>
                  rows ? (
                    <Textarea {...ids} rows={rows} maxLength={EMAIL_TEXT_LIMITS[field]} value={text[field] ?? ''} placeholder={defaults[field]} onChange={(e) => set(e.target.value)} />
                  ) : (
                    <Input {...ids} maxLength={EMAIL_TEXT_LIMITS[field]} value={text[field] ?? ''} placeholder={defaults[field]} onChange={(e) => set(e.target.value)} />
                  )
                }
              </FormField>
            );
          })}
          <FormNote message={error && !error.field ? error.message : null} />
          <FormNote tone="info" message={done} />
          <div>
            <Button type="submit" loading={save.loading}>
              Save
            </Button>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2" aria-live="polite">
          <Text size="body-sm" weight="semibold">
            Preview{preview ? `: ${preview.subject}` : ''}
          </Text>
          {preview ? (
            <iframe title="Client email preview" sandbox="" srcDoc={preview.html} className="h-96 w-full rounded-control border border-line bg-surface" />
          ) : (
            <Caption>Preparing the preview…</Caption>
          )}
          <Caption>A sample: Maria, the gallery “Maria &amp; Jonas”, no password.</Caption>
        </div>
      </form>
    </SettingsCard>
  );
}
