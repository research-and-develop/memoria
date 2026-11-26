import { fireEvent, render, screen } from '@testing-library/react';
import { forwardRef, useEffect, useImperativeHandle } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { gateView } from '@/lib/testing/galleryViews';

import { Gate } from './Gate';

const reset = vi.fn();
vi.mock('@/components/forms/Turnstile', () => ({
  // The widget is an edge (Cloudflare's script): a stub that hands over a token at once.
  Turnstile: forwardRef<{ reset: () => void }, { siteKey: string; onToken: (t: string | null) => void }>(function Stub({ siteKey, onToken }, ref) {
    useImperativeHandle(ref, () => ({ reset }));
    useEffect(() => onToken('turnstile-token'), [onToken]);
    return <div data-testid="turnstile" data-sitekey={siteKey} />;
  }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  reset.mockReset();
});

function submit(password: string) {
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Open the gallery' }));
}

describe('Gate', () => {
  it('shows the title and the studio, and hands Turnstile the view’s site key', () => {
    render(<Gate view={gateView()} reload={vi.fn()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Maria & Jonas' })).toBeInTheDocument();
    expect(screen.getByText('Lumen Studio')).toBeInTheDocument();
    expect(screen.getByTestId('turnstile')).toHaveAttribute('data-sitekey', '1x00000000000000000000AA');
  });

  it('the right password: POSTs the password and the token, then reloads into the gallery', async () => {
    const fetchSpy = vi.fn(async () => Response.json({ data: { ok: true } }));
    vi.stubGlobal('fetch', fetchSpy);
    const reload = vi.fn();
    render(<Gate view={gateView()} reload={reload} />);
    submit('  correct horse  ');
    await vi.waitFor(() => expect(reload).toHaveBeenCalled());
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/g/maria-jonas-k2m4/access');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ password: 'correct horse', turnstileToken: 'turnstile-token' });
  });

  it.each([
    [401, 'WRONG_PASSWORD', 'That password is not right.'],
    [429, 'RATE_LIMITED', 'Too many tries. Try again in a few minutes.'],
    [403, 'TURNSTILE_FAILED', 'The security check failed. Please try again.'],
    [503, 'GALLERY_UNAVAILABLE', 'Something went wrong. Please try again.'],
  ])('%i %s → “%s”, the field cleared and a new token asked for', async (status, errorCode, message) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'x', errorCode, details: { message: 'server detail' } }, { status })));
    const reload = vi.fn();
    render(<Gate view={gateView()} reload={reload} />);
    submit('wrong-password');
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText('server detail')).toBeNull();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(reset).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('the studio logo (plan p04 T4.8) in place of its name, the name as its alt', () => {
    const view = gateView();
    render(<Gate view={{ ...view, studio: { ...view.studio, logo: { light: 'https://m.example/l.png', dark: 'https://m.example/d.png' } } }} reload={vi.fn()} />);
    expect(screen.getByRole('img', { name: 'Lumen Studio' })).toHaveAttribute('src', view.gallery.theme === 'dark' ? 'https://m.example/d.png' : 'https://m.example/l.png');
  });

  it('an empty password is refused before any request', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    render(<Gate view={gateView()} reload={vi.fn()} />);
    submit('   ');
    expect(screen.getByText('Enter the gallery password.')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
