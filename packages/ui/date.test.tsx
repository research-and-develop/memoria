import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { DateText, DateZoneProvider, formatDate } from './date';

const LATE = '2026-11-09T23:30:00.000Z';

describe('@repo/ui/date', () => {
  it('without a provider: en-GB in UTC, the date style by default', () => {
    render(<DateText value={LATE} />);
    expect(screen.getByText('9 Nov 2026')).toBeInTheDocument();
  });

  it('DateText follows the nearest DateZoneProvider: the studio zone, not the viewer’s', () => {
    render(
      <DateZoneProvider zone={{ locale: 'en-GB', timeZone: 'Europe/Sofia' }}>
        <DateText value={LATE} style="dateTime" withTitle />
      </DateZoneProvider>,
    );
    const text = screen.getByText('10 Nov 2026, 01:30');
    expect(text).toHaveAttribute('title', '10 Nov 2026, 01:30');
  });

  it.each([
    [null, '—'],
    ['not a date', '—'],
  ])('%s → the fallback', (value, shown) => {
    render(<DateText value={value} />);
    expect(screen.getByText(shown)).toBeInTheDocument();
  });

  it('formatDate takes an explicit zone and a fallback', () => {
    expect(formatDate('2026-09-14', { style: 'dateLong', zone: { locale: 'de-DE', timeZone: 'UTC' } })).toBe('14. September 2026');
    expect(formatDate('x', { fallback: 'never' })).toBe('never');
  });
});
