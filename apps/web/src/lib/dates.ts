/**
 * Dates rendered on the SERVER (server components, emails, CSV), in the studio's locale and time zone
 * (Settings → Studio, plan p04 T4.11), never the host's: a Worker in any data centre and a test on
 * any laptop print the same text. A thin layer over `@repo/core/dates`, the one module that builds
 * formatters. Client components use `formatDate` / `<DateText>` from `@repo/ui/date` instead.
 * Guard: scripts/guards/no-host-locale-date.test.ts.
 */
import { DEFAULT_DATE_ZONE, formatDateIn, type DateZone } from '@repo/core/dates';

export type { DateZone } from '@repo/core/dates';

/** The studio's zone from its settings (`readStudio()`): its locale and time zone. */
export const zoneOf = (studio: { locale: string; timeZone: string }): DateZone => ({ locale: studio.locale, timeZone: studio.timeZone });

/** `9 Nov 2026, 14:05` in the zone — or '' for a value that is not a date. */
export function dateTimeLabel(iso: string | null | undefined, zone: DateZone = DEFAULT_DATE_ZONE): string {
  return formatDateIn(iso, 'dateTime', zone) ?? '';
}

/** `9 Nov 2026, 14:05 (Europe/Sofia)`: a moment in an email, with the zone named so it cannot be misread. */
export function dateTimeWithZone(iso: string | null | undefined, zone: DateZone = DEFAULT_DATE_ZONE): string {
  const label = dateTimeLabel(iso, zone);
  return label ? `${label} (${zone.timeZone})` : '';
}
