import { describe, expect, it } from 'vitest';

import { dateTimeLabel, dateTimeWithZone, zoneOf } from './dates';

const SOFIA = { locale: 'bg-BG', timeZone: 'Europe/Sofia' };

describe('server dates', () => {
  it.each([
    ['2026-11-09T14:05:00.000Z', '9 Nov 2026, 14:05'],
    ['', ''],
    [null, ''],
    ['not a date', ''],
  ])('dateTimeLabel(%j) without a zone: en-GB, UTC → %j', (input, expected) => {
    expect(dateTimeLabel(input)).toBe(expected);
  });

  it('in the studio zone: its locale and time zone', () => {
    expect(dateTimeLabel('2026-11-09T14:05:00.000Z', { locale: 'en-GB', timeZone: 'Europe/Sofia' })).toBe('9 Nov 2026, 16:05');
    // Bulgarian's own convention for the short style is numeric.
    expect(dateTimeLabel('2026-11-09T14:05:00.000Z', SOFIA)).toBe('9.11.2026 г., 16:05');
  });

  it('dateTimeWithZone names the zone; nothing for no date', () => {
    expect(dateTimeWithZone('2026-11-09T14:05:00.000Z', { locale: 'en-GB', timeZone: 'Europe/Sofia' })).toBe('9 Nov 2026, 16:05 (Europe/Sofia)');
    expect(dateTimeWithZone('2026-11-09T14:05:00.000Z')).toBe('9 Nov 2026, 14:05 (UTC)');
    expect(dateTimeWithZone(null)).toBe('');
  });

  it('zoneOf takes the studio settings', () => {
    expect(zoneOf({ ...SOFIA })).toEqual(SOFIA);
  });
});
