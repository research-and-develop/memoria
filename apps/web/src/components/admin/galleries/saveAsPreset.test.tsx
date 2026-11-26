import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SaveAsPresetCard } from './SaveAsPresetCard';

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { name: string };
    return body.name === 'Taken'
      ? new Response(JSON.stringify({ error: 'x', errorCode: 'PRESET_NAME_TAKEN', details: { field: 'name', message: 'Another preset has this name. Choose another.' } }), { status: 409 })
      : new Response(JSON.stringify({ data: { id: 'p1', name: body.name } }), { status: 201 });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('Save as preset (gallery Settings tab, T5.10)', () => {
  it('sends the name and the gallery id only: the server reads the choices', async () => {
    render(<SaveAsPresetCard galleryId="g1" />);
    await userEvent.type(screen.getByLabelText('Preset name'), 'Sofia weddings');
    await userEvent.click(screen.getByRole('button', { name: 'Save as preset' }));
    expect(await screen.findByText('Saved “Sofia weddings”. It is offered in New gallery.')).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect([url, JSON.parse(String(init.body))]).toEqual(['/api/admin/presets', { name: 'Sofia weddings', galleryId: 'g1' }]);
    expect(screen.getByLabelText('Preset name')).toHaveValue('');
  });

  it('a taken name shows under the field', async () => {
    render(<SaveAsPresetCard galleryId="g1" />);
    await userEvent.type(screen.getByLabelText('Preset name'), 'Taken');
    await userEvent.click(screen.getByRole('button', { name: 'Save as preset' }));
    expect(await screen.findByText('Another preset has this name. Choose another.')).toBeInTheDocument();
  });
});
