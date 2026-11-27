import { describe, expect, it } from 'vitest';

import { STATE_MAX_CANDIDATES, proofCookieCandidates, toVisitorState, type StateListRow } from './state';

const V = '0b5a29ce-2e47-4085-9e66-d2ec04debf13';
const W = '0b5a29ce-2e47-4085-9e66-d2ec04debf14';
const list = (over: Partial<StateListRow>): StateListRow => ({
  id: 'l',
  visitor_id: V,
  kind: 'named',
  name: null,
  submitted_at: null,
  reopened_at: null,
  submit_count: 0,
  note: null,
  shared: 0,
  ...over,
});

describe('toVisitorState (plan p07 D7.8)', () => {
  const rows = {
    visitors: [
      { id: V, name: 'Maria', email: null },
      { id: W, name: 'Someone else', email: 'x@example.com' },
    ],
    lists: [
      list({ id: 'fav', kind: 'favourites', submitted_at: '2026-11-27T10:00:00.000Z', submit_count: 1, note: 'Thanks' }),
      list({ id: 'rej', kind: 'rejected' }),
      list({ id: 'wall', kind: 'named', name: 'Print wall', shared: 1 }),
      list({ id: 'theirs', visitor_id: W, kind: 'favourites' }),
    ],
    members: [
      { list_id: 'fav', photo_id: 'p1' },
      { list_id: 'fav', photo_id: 'p2' },
      { list_id: 'rej', photo_id: 'p3' },
      { list_id: 'wall', photo_id: 'p1' },
      { list_id: 'theirs', photo_id: 'p9' },
    ],
    retouch: [
      { visitor_id: V, photo_id: 'p1', kind: 'crop' },
      { visitor_id: V, photo_id: 'p1', kind: 'skin' },
      { visitor_id: W, photo_id: 'p2', kind: 'crop' },
    ],
  };

  it("builds the visitor's state, and only theirs (rows of another candidate are dropped)", () => {
    expect(toVisitorState(V, rows)).toEqual({
      name: 'Maria',
      email: null,
      selection: { submittedAt: '2026-11-27T10:00:00.000Z', reopenedAt: null, submitCount: 1, note: 'Thanks' },
      favourites: ['p1', 'p2'],
      rejected: ['p3'],
      lists: [{ id: 'wall', name: 'Print wall', shared: true, photos: ['p1'] }],
      retouch: { p1: ['crop', 'skin'] },
    });
  });

  it('null without a visitor row', () => {
    expect(toVisitorState('0b5a29ce-2e47-4085-9e66-000000000000', rows)).toBeNull();
  });
});

describe('proofCookieCandidates', () => {
  it.each([
    [null, []],
    ['', []],
    [`mp_0123456789ab=v1.${V}.mac`, [V]],
    [`mv=v1.x.y; mp_0123456789ab=v1.${V}.mac; mp_ba9876543210=v1.${W}.mac`, [V, W]],
    [`mp_0123456789ab=v1.${V}.mac; mp_ba9876543210=v1.${V}.mac2`, [V]],
    [`mp_0123456789AB=v1.${V}.mac`, []],
    [`mp_0123=v1.${V}.mac`, []],
    [`mp_0123456789ab=v2.${V}.mac`, []],
    [`mp_0123456789ab=v1.${V.toUpperCase()}.mac`, []],
    ['mp_0123456789ab=v1.not-a-uuid.mac', []],
    [`mg_0123456789ab=v1.${V}.mac`, []],
  ])('%j → %j', (header, expected) => {
    expect(proofCookieCandidates(header)).toEqual(expected);
  });

  it(`takes at most ${STATE_MAX_CANDIDATES}`, () => {
    const header = Array.from({ length: 30 }, (_, n) => `mp_${n.toString(16).padStart(12, '0')}=v1.0b5a29ce-2e47-4085-9e66-${n.toString(16).padStart(12, '0')}.m`).join('; ');
    expect(proofCookieCandidates(header)).toHaveLength(STATE_MAX_CANDIDATES);
  });
});
