/**
 * Dates as text, in an EXPLICIT locale and time zone (plan p04 T4.11, D4.16): the studio's, from
 * Settings → Studio. The only module that builds an `Intl.DateTimeFormat` or `Intl.RelativeTimeFormat`
 * (guard `no-host-locale-date`), so no date is ever rendered in a host's or a viewer's own settings.
 *
 * - Formatters are cached per (locale, time zone, style) on `globalThis` (AGENTS.md: a process-wide
 *   singleton; in a browser that is `window`): building one is the expensive part, and a Worker has 10 ms.
 * - A calendar date (`YYYY-MM-DD`, a shoot date) is a day, not an instant: it never shifts by time zone.
 * - Locale changes month and day names and their order only; the UI's words stay the product's language.
 *
 * Import-free and pure apart from the cache: the browser, the app Worker, `worker.ts` and the relay share it.
 */

/** The locales offered in Settings → Studio (D4.16): one entry each to extend. */
export const DATE_LOCALES = Object.freeze([
  { id: 'en-GB', label: 'English (UK)' },
  { id: 'en-US', label: 'English (US)' },
  { id: 'bg-BG', label: 'Bulgarian' },
  { id: 'de-DE', label: 'German' },
  { id: 'fr-FR', label: 'French' },
  { id: 'es-ES', label: 'Spanish' },
  { id: 'it-IT', label: 'Italian' },
  { id: 'nl-NL', label: 'Dutch' },
  { id: 'pl-PL', label: 'Polish' },
  { id: 'pt-PT', label: 'Portuguese' },
  { id: 'ro-RO', label: 'Romanian' },
  { id: 'el-GR', label: 'Greek' },
] as const);

export type DateLocale = (typeof DATE_LOCALES)[number]['id'];

export const DEFAULT_LOCALE: DateLocale = 'en-GB';
export const DEFAULT_TIME_ZONE = 'UTC';

/** Where dates are read: a locale from `DATE_LOCALES` and an IANA time zone. */
export type DateZone = { locale: string; timeZone: string };

export const DEFAULT_DATE_ZONE: DateZone = Object.freeze({ locale: DEFAULT_LOCALE, timeZone: DEFAULT_TIME_ZONE });

/**
 * The named styles (en-GB shown): no free patterns, so every screen reads one date the same way.
 * `date` 9 Nov 2026 · `dateLong` 9 November 2026 · `dateTime` 9 Nov 2026, 14:05 · `dayTime` 9 Nov, 14:05
 * (no year: a date this week or next) · `time` 14:05.
 */
export const DATE_STYLES = Object.freeze({
  date: { day: 'numeric', month: 'short', year: 'numeric' },
  dateLong: { day: 'numeric', month: 'long', year: 'numeric' },
  dateTime: { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' },
  dayTime: { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
  time: { hour: '2-digit', minute: '2-digit' },
} satisfies Record<string, Intl.DateTimeFormatOptions>);

export type DateStyle = keyof typeof DATE_STYLES;

export const isDateLocale = (value: unknown): value is DateLocale => typeof value === 'string' && DATE_LOCALES.some((l) => l.id === value);

type Cache = Map<string, Intl.DateTimeFormat | Intl.RelativeTimeFormat>;
const CACHE = Symbol.for('memoria.dateFormatters');

function cached<T extends Intl.DateTimeFormat | Intl.RelativeTimeFormat>(key: string, make: () => T): T {
  const holder = globalThis as unknown as Record<symbol, Cache | undefined>;
  const cache = (holder[CACHE] ??= new Map());
  let formatter = cache.get(key) as T | undefined;
  if (!formatter) {
    formatter = make();
    cache.set(key, formatter);
  }
  return formatter;
}

function dateFormatter(locale: string, timeZone: string, style: DateStyle | 'iso'): Intl.DateTimeFormat {
  return cached(`d|${locale}|${timeZone}|${style}`, () =>
    style === 'iso'
      ? // en-CA formats as YYYY-MM-DD.
        new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      : new Intl.DateTimeFormat(locale, { timeZone, ...DATE_STYLES[style] }),
  );
}

/** Whether the runtime knows an IANA time zone (`Europe/Sofia`; `UTC`). */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 64) return false;
  try {
    dateFormatter(DEFAULT_LOCALE, value, 'date');
    return true;
  } catch {
    return false;
  }
}

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A value as a moment: an ISO string, epoch ms or a Date; null when it is not one. */
export function toInstant(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * A date as text in a zone. A calendar date (`YYYY-MM-DD`) is formatted as that day wherever the zone
 * is; anything else is an instant shown in the zone's time zone. Null for a value that is not a date.
 */
export function formatDateIn(value: string | number | Date | null | undefined, style: DateStyle, zone: DateZone = DEFAULT_DATE_ZONE): string | null {
  if (typeof value === 'string') {
    const day = CALENDAR_DATE.exec(value);
    if (day) {
      const utc = new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])));
      // `Date.UTC` rolls 2026-02-30 into March and month 13 into January: the day must come back as typed.
      if (Number.isNaN(utc.getTime()) || utc.getUTCMonth() !== Number(day[2]) - 1 || utc.getUTCDate() !== Number(day[3])) return null;
      return dateFormatter(zone.locale, 'UTC', style).format(utc);
    }
  }
  const instant = toInstant(value);
  return instant ? dateFormatter(zone.locale, zone.timeZone, style).format(instant) : null;
}

const RELATIVE_UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
];

/** "3 minutes ago", "in 2 days", "now" in the zone's locale; null for a value that is not a date. */
export function formatFromNow(value: string | number | Date | null | undefined, zone: DateZone = DEFAULT_DATE_ZONE, now: number = Date.now()): string | null {
  const instant = toInstant(value);
  if (!instant) return null;
  const seconds = Math.round((instant.getTime() - now) / 1000);
  const [unit, size] = RELATIVE_UNITS.find(([, s]) => Math.abs(seconds) >= s) ?? ['second', 1];
  const formatter = cached(`r|${zone.locale}`, () => new Intl.RelativeTimeFormat(zone.locale, { numeric: 'auto' }));
  return formatter.format(Math.round(seconds / size), unit);
}

/** Today's calendar date (`YYYY-MM-DD`) in a time zone. */
export function calendarDateIn(timeZone: string, now: Date = new Date()): string {
  return dateFormatter(DEFAULT_LOCALE, timeZone, 'iso').format(now);
}

/**
 * This device's time zone, as a SUGGESTION for Settings → Studio (never applied silently): the one
 * place a host's zone is read on purpose. Null when the runtime does not say.
 */
export function deviceTimeZone(): string | null {
  const zone = new Intl.DateTimeFormat(DEFAULT_LOCALE).resolvedOptions().timeZone;
  return isTimeZone(zone) ? zone : null;
}

/** The IANA time zones the runtime knows, `UTC` first (the default; some runtimes leave it out). */
export function timeZoneOptions(): string[] {
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return [DEFAULT_TIME_ZONE, ...zones.filter((z) => z !== DEFAULT_TIME_ZONE)];
}
