'use client';

import * as React from 'react';

import { DEFAULT_DATE_ZONE, formatDateIn, formatFromNow, toInstant, type DateStyle, type DateZone } from '@repo/core/dates';

import { twMerge } from './cn';

/**
 * The house date formatter for client components. Every date goes through `formatDate` / `DateText`,
 * which format in the STUDIO's locale and time zone (Settings → Studio, plan p04 T4.11) through
 * `@repo/core/dates`: never the viewer's or the host's, so the photographer and a client read one
 * date the same way. Named styles, no free patterns (`DATE_STYLES`: `date`, `dateLong`, `dateTime`,
 * `dayTime`, `time`). The zone comes from `DateZoneProvider` (the app's `AppProvider`, the client
 * gallery's root); without one, en-GB in UTC.
 * Guard: scripts/guards/no-host-locale-date.test.ts.
 */

const DateZoneContext = React.createContext<DateZone>(DEFAULT_DATE_ZONE);

export function DateZoneProvider({ zone, children }: { zone: DateZone; children: React.ReactNode }) {
  const value = React.useMemo(() => ({ locale: zone.locale, timeZone: zone.timeZone }), [zone.locale, zone.timeZone]);
  return <DateZoneContext.Provider value={value}>{children}</DateZoneContext.Provider>;
}

/** The studio's locale and time zone (from the nearest `DateZoneProvider`). */
export function useDateZone(): DateZone {
  return React.useContext(DateZoneContext);
}

export type FormatDateOptions = {
  /** A named style (default `date`: 9 Nov 2026). */
  style?: DateStyle;
  /** Relative: "3 minutes ago". */
  fromNow?: boolean;
  /** Text when the value is empty or invalid. */
  fallback?: string | null;
  /** Where to read it (default en-GB, UTC); components take `useDateZone()`. */
  zone?: DateZone;
};

export { toInstant as toDate };

export function formatDate(value: string | number | Date | null | undefined, options: FormatDateOptions = {}): string | null {
  const zone = options.zone ?? DEFAULT_DATE_ZONE;
  const text = options.fromNow ? formatFromNow(value, zone) : formatDateIn(value, options.style ?? 'date', zone);
  return text ?? options.fallback ?? null;
}

export type DateTextProps = Omit<FormatDateOptions, 'zone'> & {
  value: string | number | Date | null | undefined;
  className?: string;
  /** Hover title: the full date and time. */
  withTitle?: boolean;
};

export function DateText({ value, className, withTitle, style, fromNow, fallback }: DateTextProps) {
  const zone = useDateZone();
  const text = formatDate(value, { style, fromNow, fallback, zone });
  return (
    <span className={twMerge('tabular-nums', className)} title={withTitle ? (formatDate(value, { style: 'dateTime', zone }) ?? undefined) : undefined}>
      {text ?? fallback ?? '—'}
    </span>
  );
}
