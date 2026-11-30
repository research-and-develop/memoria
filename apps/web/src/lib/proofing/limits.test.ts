import { describe, expect, it } from 'vitest';

import { windowStart } from '@/lib/security/rateLimit';

import { galleryNotesRule, visitorRule, visitorWindowStart } from './limits';

describe('visitor rate rules (plan p07, Errors and limits)', () => {
  it.each([
    ['proof', 120, 600],
    ['identity', 20, 3600],
    ['selection', 20, 3600],
    ['notes', 30, 600],
    ['threads', 120, 600],
    ['lists', 30, 3600],
  ] as const)('%s: %i per %is, bucketed by the visitor id', (action, limit, windowSeconds) => {
    expect(visitorRule(action, 'v-1')).toEqual({ bucket: `proofing:${action}:v-1`, limit, windowSeconds });
  });

  it('notes per gallery: 1,000 a day, bucketed by the gallery id (D7.14)', () => {
    expect(galleryNotesRule('g-1')).toEqual({ bucket: 'proofing:notes-gallery:g-1', limit: 1000, windowSeconds: 86_400 });
  });

  it.each(['2026-11-27T10:09:59.999Z', '2026-11-27T10:10:00.000Z', '2026-11-27T23:59:59.000Z'])('the edge window of %s equals the server one', (iso) => {
    const now = new Date(iso);
    for (const seconds of [600, 3600]) expect(visitorWindowStart(now, seconds)).toBe(windowStart(now, seconds));
  });
});
