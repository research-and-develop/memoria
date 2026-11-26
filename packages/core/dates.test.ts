import { describe, expect, it } from 'vitest';

import { calendarDateIn, DATE_LOCALES, deviceTimeZone, formatDateIn, formatFromNow, isDateLocale, isTimeZone, timeZoneOptions, toInstant } from './dates';

// 23:30 UTC on 9 November: already the 10th in Sofia (UTC+2), still the 9th in New York.
const LATE = '2026-11-09T23:30:00.000Z';
const SOFIA = { locale: 'en-GB', timeZone: 'Europe/Sofia' };

describe('formatDateIn', () => {
  it.each([
    ['date, UTC', LATE, 'date', { locale: 'en-GB', timeZone: 'UTC' }, '9 Nov 2026'],
    ['date, Sofia: the instant is the next day there', LATE, 'date', SOFIA, '10 Nov 2026'],
    ['date, New York', LATE, 'date', { locale: 'en-GB', timeZone: 'America/New_York' }, '9 Nov 2026'],
    ['dateLong', LATE, 'dateLong', SOFIA, '10 November 2026'],
    ['dateTime', LATE, 'dateTime', SOFIA, '10 Nov 2026, 01:30'],
    ['dayTime (no year)', LATE, 'dayTime', SOFIA, '10 Nov, 01:30'],
    ['time', LATE, 'time', SOFIA, '01:30'],
    ['en-US order', LATE, 'date', { locale: 'en-US', timeZone: 'UTC' }, 'Nov 9, 2026'],
    ['a calendar date never shifts, whatever the zone', '2026-09-14', 'dateLong', { locale: 'en-GB', timeZone: 'Pacific/Kiritimati' }, '14 September 2026'],
    ['a calendar date, the other way round the world', '2026-09-14', 'date', { locale: 'en-GB', timeZone: 'Pacific/Pago_Pago' }, '14 Sept 2026'],
  ] as const)('%s', (_label, value, style, zone, text) => {
    expect(formatDateIn(value, style, zone)).toBe(text);
  });

  it.each([
    ['bg-BG', '14 септември 2026'],
    ['de-DE', '14. September 2026'],
    ['fr-FR', '14 septembre 2026'],
  ])('%s month names (the locale changes names and order only)', (locale, text) => {
    expect(formatDateIn('2026-09-14', 'dateLong', { locale, timeZone: 'UTC' })?.replace(/\s*г\.$/, '')).toBe(text);
  });

  it.each([null, undefined, '', 'not a date', '2026-02-30', '2026-13-01'])('%s → null', (value) => {
    expect(formatDateIn(value, 'date')).toBeNull();
  });

  it('epoch ms and Date objects', () => {
    const ms = Date.parse(LATE);
    expect(formatDateIn(ms, 'date', SOFIA)).toBe('10 Nov 2026');
    expect(formatDateIn(new Date(ms), 'date', SOFIA)).toBe('10 Nov 2026');
  });
});

describe('formatFromNow', () => {
  const now = Date.parse('2026-11-09T12:00:00.000Z');
  it.each([
    ['2026-11-09T12:00:00.000Z', 'en-GB', 'now'],
    ['2026-11-09T11:57:00.000Z', 'en-GB', '3 minutes ago'],
    ['2026-11-08T12:00:00.000Z', 'en-GB', 'yesterday'],
    ['2026-11-11T12:00:00.000Z', 'en-GB', 'in 2 days'],
    ['2026-11-09T09:00:00.000Z', 'bg-BG', 'преди 3 часа'],
  ])('%s in %s → %s', (value, locale, text) => {
    expect(formatFromNow(value, { locale, timeZone: 'UTC' }, now)).toBe(text);
  });

  it('not a date → null', () => {
    expect(formatFromNow('nope')).toBeNull();
  });
});

describe('the zone checks', () => {
  it.each([
    ['UTC', true],
    ['Europe/Sofia', true],
    ['America/Argentina/Buenos_Aires', true],
    ['Mars/Olympus', false],
    ['', false],
    [42, false],
  ])('isTimeZone(%s) = %s', (value, ok) => {
    expect(isTimeZone(value)).toBe(ok);
  });

  it('every offered locale is one the runtime formats in, and only those pass', () => {
    for (const { id } of DATE_LOCALES) expect(Intl.DateTimeFormat.supportedLocalesOf(id)).toEqual([id]);
    expect(isDateLocale('bg-BG')).toBe(true);
    expect(isDateLocale('xx-XX')).toBe(false);
  });

  it('calendarDateIn: today in a time zone', () => {
    expect(calendarDateIn('UTC', new Date(LATE))).toBe('2026-11-09');
    expect(calendarDateIn('Europe/Sofia', new Date(LATE))).toBe('2026-11-10');
  });

  it('toInstant', () => {
    expect(toInstant(LATE)?.toISOString()).toBe(LATE);
    expect(toInstant('x')).toBeNull();
  });
});

describe('the formatter cache', () => {
  it('one formatter per locale, zone and style, on globalThis', () => {
    formatDateIn(LATE, 'date', SOFIA);
    const cache = (globalThis as unknown as Record<symbol, Map<string, unknown>>)[Symbol.for('memoria.dateFormatters')]!;
    const size = cache.size;
    formatDateIn('2026-01-01T00:00:00Z', 'date', SOFIA);
    expect(cache.size).toBe(size);
    expect(cache.has('d|en-GB|Europe/Sofia|date')).toBe(true);
  });
});

describe('the time zone choices', () => {
  it('deviceTimeZone is a zone the runtime knows', () => {
    const zone = deviceTimeZone();
    expect(zone === null || isTimeZone(zone)).toBe(true);
  });

  it('timeZoneOptions: UTC first, then the runtime zones, each once', () => {
    const zones = timeZoneOptions();
    expect(zones[0]).toBe('UTC');
    expect(zones).toContain('Europe/Sofia');
    expect(new Set(zones).size).toBe(zones.length);
  });
});
