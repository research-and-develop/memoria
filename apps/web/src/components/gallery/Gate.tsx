'use client';

import { useRef, useState, type FormEvent } from 'react';

import { Button } from '@repo/ui/button';
import { useApi } from '@repo/ui/hooks/useApi';
import { FormField, Input } from '@repo/ui/input';
import { Display, Text } from '@repo/ui/typography';

import { Turnstile, type TurnstileHandle } from '@/components/forms/Turnstile';
import type { GalleryGateView } from '@/lib/edge/gallery/view';
import { parseGateInput } from '@/lib/galleries/parseGateInput';

import { StudioMark } from './StudioMark';

/** Messages by the route's `errorCode` (plan p06 D6.10): never more detail than "not right". */
const MESSAGES: Record<string, string> = {
  WRONG_PASSWORD: 'That password is not right.',
  RATE_LIMITED: 'Too many tries. Try again in a few minutes.',
  TURNSTILE_FAILED: 'The security check failed. Please try again.',
};
const FALLBACK = 'Something went wrong. Please try again.';

/**
 * The password gate of a gallery (plan p06 T6.5): the title, the studio, a password field and
 * Turnstile with the view's site key (the prop-only `Turnstile`: a gallery has no `AppProvider`).
 * The right password sets the access cookie; the page then reloads into the gallery.
 */
export function Gate({ view, reload = () => window.location.reload() }: { view: GalleryGateView; reload?: () => void }) {
  const [password, setPassword] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileHandle>(null);
  const { execute, loading } = useApi<{ ok: true }>(`/api/g/${view.gallery.slug}/access`, { method: 'POST' });

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseGateInput({ password, turnstileToken: token ?? '' });
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    if (!token) {
      setError('Wait for the security check, then try again.');
      return;
    }
    setError(null);
    const result = await execute(parsed.value);
    if (result.error) {
      if (result.error.errorCode === 'ABORT_ERROR') return;
      setError(MESSAGES[result.error.errorCode] ?? FALLBACK);
      setPassword('');
      turnstileRef.current?.reset();
      return;
    }
    reload();
  };

  return (
    <main id="gallery" className="flex min-h-dvh flex-col items-center justify-center bg-ground px-4 py-16 text-ink">
      <div className="flex w-full max-w-sm flex-col gap-8">
        <div className="flex flex-col gap-2 text-center">
          <StudioMark
            studio={view.studio}
            theme={view.gallery.theme}
            className="mx-auto"
            fallback={
              <Text size="body-sm" tone="muted" weight="semibold">
                {view.studio.name}
              </Text>
            }
          />
          <Display size="lg" as="h1">
            {view.gallery.title}
          </Display>
          <Text as="p" tone="ink2">
            This gallery is private. Enter the password you were given.
          </Text>
        </div>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
          <FormField label="Password" error={error}>
            {(ids) => <Input {...ids} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />}
          </FormField>
          <Turnstile
            ref={turnstileRef}
            siteKey={view.turnstileSiteKey}
            action="gallery-gate"
            theme={view.gallery.theme}
            onToken={setToken}
            onError={() => setError('The security check did not load. Reload the page.')}
          />
          <Button type="submit" variant="primary" size="lg" loading={loading} className="w-full">
            Open the gallery
          </Button>
        </form>
      </div>
    </main>
  );
}
