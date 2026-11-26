'use client';

import { useEffect, useState } from 'react';

import { Button, type ButtonVariant } from '@repo/ui/button';

/**
 * Share the gallery (plan p06 D6.18): the Web Share API where the device has it, else the link is
 * copied. The link is the page's own address without its query (a preview token never leaves) or
 * hash. No third-party share buttons.
 */
export function galleryLink(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

export function ShareButton({ title, variant = 'ghost', className }: { title: string; variant?: ButtonVariant; className?: string }) {
  const [status, setStatus] = useState<'copied' | 'failed' | null>(null);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), 4000);
    return () => window.clearTimeout(timer);
  }, [status]);

  const share = async () => {
    const url = galleryLink();
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url });
        return;
      } catch (e) {
        // Closed by the person: nothing to do. Anything else: fall back to copying.
        if ((e as Error)?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      <span role="status" className="font-sans text-caption text-ink-muted">
        {status === 'copied' ? 'Link copied' : status === 'failed' ? 'Copy the address from the address bar' : ''}
      </span>
      <Button variant={variant} size="sm" onClick={share} className={className}>
        Share
      </Button>
    </span>
  );
}
