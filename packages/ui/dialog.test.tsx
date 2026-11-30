import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dialog } from './dialog';

function Harness({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <Dialog
        open={open}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        aria-label="Example"
      >
        <button onClick={() => setOpen(false)}>Done</button>
      </Dialog>
    </>
  );
}

const dialog = () => document.querySelector('dialog') as HTMLDialogElement;

describe('Dialog', () => {
  it.each([
    ['modal', ['m-auto', 'max-w-md', 'bg-surface'], 'p-6'],
    ['drawer', ['mr-auto', 'w-drawer'], 'h-full'],
    ['fullscreen', ['m-0', 'h-dvh', 'w-screen', 'max-w-none', 'max-h-none', 'bg-ground'], 'h-full'],
  ] as const)('the %s variant', (variant, dialogClasses, contentClass) => {
    render(
      <Dialog open onClose={() => {}} variant={variant} aria-label="Example" className={variant === 'fullscreen' ? 'bg-ground' : undefined}>
        x
      </Dialog>,
    );
    expect(dialog()).toHaveClass(...dialogClasses);
    // The owner's fill replaces the default one (twMerge), it is not added next to it.
    if (variant === 'fullscreen') expect(dialog()).not.toHaveClass('bg-surface');
    expect(dialog().firstElementChild).toHaveClass(contentClass);
  });

  it('opens with the prop, locks the page scroll, and on close restores it and returns focus', () => {
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    expect(dialog()).toHaveAttribute('open');
    expect(document.documentElement.style.overflow).toBe('hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(dialog()).not.toHaveAttribute('open');
    expect(document.documentElement.style.overflow).toBe('');
    expect(opener).toHaveFocus();
  });

  it('a click on the backdrop closes it; a click inside does not', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.click(dialog().firstElementChild as Element);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(dialog());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog()).not.toHaveAttribute('open');
  });

  it('a close from the browser (Esc) tells the owner', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    dialog().close();
    expect(onClose).toHaveBeenCalled();
    expect(dialog()).not.toHaveAttribute('open');
  });

  describe('as browsers do it: `close` fires as a queued task, after close() returns', () => {
    const syncClose = HTMLDialogElement.prototype.close;
    const queued = () => {
      HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
        this.removeAttribute('open');
        setTimeout(() => this.dispatchEvent(new Event('close')), 0);
      };
    };
    const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));
    afterEach(() => {
      HTMLDialogElement.prototype.close = syncClose;
    });

    it('mounted open under StrictMode (the double effect closes and reopens it): stays open, the owner hears nothing', async () => {
      queued();
      const onClose = vi.fn();
      render(
        <StrictMode>
          <Dialog open onClose={onClose} aria-label="Example">
            x
          </Dialog>
        </StrictMode>,
      );
      await tick();
      expect(onClose).not.toHaveBeenCalled();
      expect(dialog()).toHaveAttribute('open');
      // A close from the browser afterwards still tells the owner.
      dialog().close();
      await tick();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closed with the prop: the owner hears nothing', async () => {
      queued();
      const onClose = vi.fn();
      render(<Harness onClose={onClose} />);
      fireEvent.click(screen.getByRole('button', { name: 'Open' }));
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      await tick();
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});
