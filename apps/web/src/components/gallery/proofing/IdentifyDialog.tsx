'use client';

import { useRef, useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { Dialog } from '@repo/ui/dialog';
import { FormField, Input } from '@repo/ui/input';
import { Display, Text } from '@repo/ui/typography';

import { Turnstile, type TurnstileHandle } from '@/components/forms/Turnstile';
import { parseVisitorIdentity, type IdentifyMode } from '@/lib/proofing/parseVisitorInput';

import { useIdentity, useIdentityPort } from '../visitor/context';

/** Hearts, or downloads only (a gallery without hearts, p09 D9.4): what the dialog is for. */
export type IdentifyPurpose = 'favourites' | 'downloads';

const COPY: Record<IdentifyPurpose, Record<IdentifyMode, { title: string; lead: string }>> = {
  favourites: {
    none: { title: 'Start choosing', lead: 'A quick check first, then your favourites are kept in this browser.' },
    name: { title: 'Who is choosing?', lead: 'Your name keeps your favourites together in this browser.' },
    email: { title: 'Who is choosing?', lead: 'Your email keeps your favourites together in this browser.' },
    either: { title: 'Who is choosing?', lead: 'Your email or your name keeps your favourites together in this browser.' },
  },
  downloads: {
    none: { title: 'Before you download', lead: 'A quick check first, then downloads are open in this browser.' },
    name: { title: 'Who is downloading?', lead: 'Your name is asked once in this browser.' },
    email: { title: 'Who is downloading?', lead: 'Your email is asked once in this browser.' },
    either: { title: 'Who is downloading?', lead: 'Your email or your name is asked once in this browser.' },
  },
};

/**
 * Who you are (plan p07 D7.3, D7.20, D7.23): asked at the first heart, its fields following the gallery's
 * `settings.identify`, with Turnstile (the prop-only `Turnstile`: a gallery has no `AppProvider`). When
 * the gallery now asks for more than the visitor gave (`more`), the same dialog, prefilled, without
 * Turnstile (the `mp_` cookie authenticates it). Cancel drops the heart that opened it. D7.22: says who
 * sees the name.
 */
export function IdentifyDialog({
  studioName,
  theme,
  purpose = 'favourites',
}: {
  studioName: string;
  theme: 'light' | 'dark' | 'auto';
  purpose?: IdentifyPurpose;
}) {
  const store = useIdentityPort();
  const state = useIdentity();
  const open = Boolean(store && state?.identify);
  return store && state && open ? <IdentifyForm studioName={studioName} theme={theme} purpose={purpose} /> : null;
}

function IdentifyForm({ studioName, theme, purpose }: { studioName: string; theme: 'light' | 'dark' | 'auto'; purpose: IdentifyPurpose }) {
  const store = useIdentityPort()!;
  const state = useIdentity()!;
  const mode = store.identifyMode;
  const more = state.identify === 'more';
  const [name, setName] = useState(more ? (state.me?.name ?? '') : '');
  const [email, setEmail] = useState(more ? (state.me?.email ?? '') : '');
  const [contact, setContact] = useState(more ? (state.me?.email ?? state.me?.name ?? '') : '');
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const [sending, setSending] = useState(false);
  const turnstileRef = useRef<TurnstileHandle>(null);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const fields = mode === 'either' ? { contact } : { name, email };
    const parsed = parseVisitorIdentity(fields, mode);
    if (!parsed.ok) {
      setError({ field: parsed.field, message: parsed.message });
      return;
    }
    if (!more && !token) {
      setError({ field: null, message: 'Wait for the security check, then try again.' });
      return;
    }
    setError(null);
    setSending(true);
    const result = await store.identify(more ? fields : { ...fields, turnstileToken: token ?? '' });
    setSending(false);
    if (!result.ok) {
      setError({ field: result.field, message: result.message });
      turnstileRef.current?.reset();
    }
  };

  const fieldError = (field: string) => (error?.field === field ? error.message : null);
  const copy = COPY[purpose][mode];

  return (
    <Dialog open onClose={() => store.cancelIdentify()} aria-labelledby="identify-title" className="bg-surface text-ink">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Display size="md" as="h2" id="identify-title">
            {more ? 'One more thing' : copy.title}
          </Display>
          <Text as="p" tone="ink2">
            {more ? 'The gallery now asks for a little more before you go on.' : copy.lead}
          </Text>
        </div>
        {mode === 'name' || mode === 'email' ? (
          <>
            <FormField label={mode === 'name' ? 'Your name' : 'Your name (optional)'} error={fieldError('name')}>
              {(ids) => <Input {...ids} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus={mode === 'name'} />}
            </FormField>
            <FormField label={mode === 'email' ? 'Your email' : 'Your email (optional)'} error={fieldError('email')}>
              {(ids) => <Input {...ids} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={mode === 'email'} />}
            </FormField>
          </>
        ) : null}
        {mode === 'either' ? (
          <FormField label="Your email or name" error={fieldError('contact')}>
            {(ids) => <Input {...ids} autoComplete="email" value={contact} onChange={(e) => setContact(e.target.value)} autoFocus />}
          </FormField>
        ) : null}
        {mode !== 'none' ? (
          <Text as="p" size="body-sm" tone="muted">
            {purpose === 'downloads'
              ? mode === 'email'
                ? `${studioName} asked for your email to download. It is shown to them with what you download.`
                : `What you enter is shown to ${studioName} with what you download.`
              : `What you enter is shown to ${studioName} with your favourites.`}
          </Text>
        ) : null}
        {more ? null : (
          <Turnstile
            ref={turnstileRef}
            siteKey={store.turnstileSiteKey}
            action="gallery-proof"
            theme={theme}
            onToken={setToken}
            onError={() => setError({ field: null, message: 'The security check did not load. Reload the page.' })}
          />
        )}
        {error && error.field === null ? (
          <Text as="p" size="body-sm" tone="alert" role="alert">
            {error.message}
          </Text>
        ) : null}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="ghost" onClick={() => store.cancelIdentify()}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={sending}>
            Continue
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
