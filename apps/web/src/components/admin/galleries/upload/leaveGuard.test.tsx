import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useLeaveGuard } from './useLeaveGuard';

/** The leave guard (plan p05 T5.5, M5): on while an upload or a reprocess runs, whichever tab is open. */
const store = vi.hoisted(() => ({
  uploading: false,
  feeding: false,
  listeners: new Set<() => void>(),
}));
const fake = (running: () => boolean) => ({
  subscribe: (listener: () => void) => {
    store.listeners.add(listener);
    return () => store.listeners.delete(listener);
  },
  getSnapshot: () => ({ running: running() }),
});
vi.mock('@/lib/images/uploaderStore', () => ({
  uploaderFor: () => fake(() => store.uploading),
  reprocessFeederFor: () => fake(() => store.feeding),
}));

function Guarded() {
  useLeaveGuard('g1');
  return null;
}
const set = (next: { uploading?: boolean; feeding?: boolean }) =>
  act(() => {
    Object.assign(store, next);
    for (const l of [...store.listeners]) l();
  });
const leaving = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

afterEach(() => {
  store.uploading = false;
  store.feeding = false;
});

describe('useLeaveGuard', () => {
  it.each([
    ['an upload or a replace', { uploading: true }],
    ['a reprocess still fetching originals', { feeding: true }],
  ])('asks while %s runs, and stops asking when it ends', (_, running) => {
    render(<Guarded />);
    expect(leaving()).toBe(false);
    set(running);
    expect(leaving()).toBe(true);
    set({ uploading: false, feeding: false });
    expect(leaving()).toBe(false);
  });
});
