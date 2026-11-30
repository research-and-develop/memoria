import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { NotesThread, THREAD_NOTE_MAX, type ThreadNote } from './NotesThread';

/** One thread on a photo (plan p07 D7.14): prop-driven, text only, the viewer's notes on their side. */
const NOTES: ThreadNote[] = [
  { id: 'n1', author: 'visitor', body: 'Can this be <b>brighter</b>?\nThanks', createdAt: '2026-11-27T10:00:00.000Z' },
  { id: 'n2', author: 'studio', body: 'Of course.', createdAt: '2026-11-27T11:00:00.000Z' },
];
const NAMES = { visitor: 'Maria', studio: 'North Light' };

describe('NotesThread', () => {
  it('renders every body as text, never HTML, keeping line breaks; names each side', () => {
    const { container } = render(<NotesThread notes={NOTES} you="visitor" names={{ ...NAMES, visitor: 'You' }} />);
    expect(container.querySelector('b')).toBeNull();
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Can this be <b>brighter</b>?');
    expect(within(items[0]!).getByText(/brighter/).textContent).toContain('\n');
    expect(items[0]).toHaveTextContent('You');
    expect(items[1]).toHaveTextContent('North Light');
    // Without onSend there is no box; without onDelete, no Delete.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
  });

  it('sends the trimmed text, clears the box once sent; a blank box cannot be sent', async () => {
    const onSend = vi.fn(async () => null);
    render(<NotesThread notes={[]} you="visitor" names={NAMES} onSend={onSend} placeholder="Write to the studio" />);
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    const box = screen.getByRole('textbox', { name: 'Write to the studio' });
    expect(box).toHaveAttribute('maxlength', String(THREAD_NOTE_MAX));
    await userEvent.type(box, '  Crop it a little  ');
    await userEvent.click(send);
    expect(onSend).toHaveBeenCalledWith('Crop it a little');
    await waitFor(() => expect(box).toHaveValue(''));
  });

  it('keeps the text and shows the error when sending fails', async () => {
    const onSend = vi.fn(async () => 'You have left 200 notes in this gallery, the most it takes.');
    render(<NotesThread notes={[]} you="visitor" names={NAMES} onSend={onSend} />);
    const box = screen.getByRole('textbox');
    await userEvent.type(box, 'One more');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('200 notes');
    expect(box).toHaveValue('One more');
    expect(box).toHaveAttribute('aria-invalid', 'true');
  });

  it('offers Delete on every note when the owner can delete', async () => {
    const onDelete = vi.fn();
    render(<NotesThread notes={NOTES} you="studio" names={NAMES} onDelete={onDelete} />);
    const deletes = screen.getAllByRole('button', { name: 'Delete this note' });
    expect(deletes).toHaveLength(2);
    await userEvent.click(deletes[1]!);
    expect(onDelete).toHaveBeenCalledWith(NOTES[1]);
  });
});
