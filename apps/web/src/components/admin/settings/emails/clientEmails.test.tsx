import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EMAIL_TEXT_DEFAULTS } from '@/lib/settings/parseEmailTexts';

import { ClientEmailsCard } from './ClientEmailsCard';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/settings/emails' }));

let fetchMock: ReturnType<typeof vi.fn>;
const calls = () => fetchMock.mock.calls.map((c) => [String(c[0]), JSON.parse(String((c[1] as RequestInit).body))] as const);

beforeEach(() => {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (url.endsWith('/preview')) return new Response(JSON.stringify({ data: { subject: 'Preview subject', html: '<p>hi</p>', text: 'hi' } }), { status: 200 });
    if (body['gallery.ready']?.subject?.includes('{client}')) {
      return new Response(JSON.stringify({ error: 'x', errorCode: 'INVALID_PARAMS', details: { field: 'gallery.ready.subject', message: 'The client’s name cannot go in the subject.' } }), { status: 400 });
    }
    return new Response(JSON.stringify({ data: body }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  router.refresh.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const DEFAULTS = { subject: '{gallery} — your photos are ready', intro: 'Hello {client},', signOff: 'North Light' };
const mount = () => render(<ClientEmailsCard initial={EMAIL_TEXT_DEFAULTS} defaults={DEFAULTS} />);

describe('Settings → Emails → Client emails', () => {
  it('empty fields show the built-in words; the preview is rendered by the server in a sandboxed frame', async () => {
    mount();
    expect(screen.getByLabelText('Subject')).toHaveAttribute('placeholder', DEFAULTS.subject);
    const frame = await screen.findByTitle('Client email preview', {}, { timeout: 2000 });
    expect(frame).toHaveAttribute('sandbox', '');
    expect(screen.getByText('Preview: Preview subject')).toBeInTheDocument();
    expect(calls()[0]).toEqual(['/api/admin/settings/email-texts/preview', { 'gallery.ready': { subject: null, intro: null, signOff: null } }]);
  });

  it('Save sends the typed words (empty = null) and refreshes', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(screen.getByLabelText('Subject'), 'Photos: {{gallery}');
    await user.type(screen.getByLabelText('Sign-off'), 'Niko');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Saved\. The next/)).toBeInTheDocument();
    const saved = calls().filter(([url]) => url === '/api/admin/settings/email-texts').at(-1)!;
    expect(saved[1]).toEqual({ 'gallery.ready': { subject: 'Photos: {gallery}', intro: null, signOff: 'Niko' } });
    expect(router.refresh).toHaveBeenCalled();
  });

  it('a refused field shows its message under it', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(screen.getByLabelText('Subject'), 'For {{client}');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const card = screen.getByRole('region', { name: 'Client emails' });
    expect(await within(card).findByText('The client’s name cannot go in the subject.')).toBeInTheDocument();
    await act(async () => {});
    expect(router.refresh).not.toHaveBeenCalled();
  });
});
