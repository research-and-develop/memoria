/**
 * Guard: no date is rendered in the HOST locale.
 *
 * `toLocaleDateString()` / `toLocaleString(undefined, …)` / `Intl.DateTimeFormat()`
 * take whatever the machine speaks: under Node a test passes on one
 * workstation and fails on a colleague's, and in the browser the same call
 * follows the viewer's OS, so two users read one date two ways.
 * Render through `formatDate` / `DateText` from `@repo/ui/date`, or pin the
 * locale explicitly ('en-GB'). Tests are scanned too.
 *
 * `@repo/ui/date` is a client module: a server component (an `app/**` file
 * without 'use client') cannot CALL `formatDate` from it — it renders `<DateText>`
 * or a server helper with an explicit locale and time zone (`apps/web/src/lib/dates.ts`).
 *
 * And only `packages/core/dates.ts` builds a date formatter (`Intl.DateTimeFormat`,
 * `Intl.RelativeTimeFormat`): it always passes the studio's locale AND time zone (plan
 * p04 T4.11) and caches the formatter, so no other file can format in a host's zone or
 * pay for a new formatter per call. Tests may build them (to check results).
 */
import { describe, expect, it } from 'vitest';

import { readSourceFiles, stripComments } from '@repo/core/testing/sourceIndex';

const ROOTS = ['apps/web', 'packages', 'scripts'];
const FORMATTER_HOME = 'packages/core/dates.ts';
const FORMATTER_RE = /\bIntl\s*\.\s*(?:DateTimeFormat|RelativeTimeFormat)\s*\(/;

/** Whether a (comment-stripped) source builds a date formatter. */
function buildsFormatter(text: string): boolean {
  return FORMATTER_RE.test(text);
}

const HOST_LOCALE_RES = [
  /\.toLocale(?:Date|Time)?String\(\s*undefined\b/g,
  /\.toLocale(?:Date|Time)String\(\s*\)/g,
  /Intl\.DateTimeFormat\(\s*(?:undefined\b|\))/g,
  /new Date\([^()]*\)\s*\.toLocaleString\(\s*\)/g,
];

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

describe('dates are never rendered in the host locale', () => {
  const files = readSourceFiles({ roots: ROOTS, extensions: ['.ts', '.tsx'] }).filter(
    // This file names every banned spelling in its own regexes.
    (f) => !f.path.endsWith('no-host-locale-date.test.ts'),
  );

  it('scans real source files', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it('finds none', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = stripComments(file.text);
      for (const re of HOST_LOCALE_RES) {
        for (const m of text.matchAll(re)) offenders.push(`${file.path}:${lineOf(text, m.index ?? 0)}`);
      }
    }
    expect(
      offenders,
      'A date is rendered in the host locale. Use formatDate / DateText from @repo/ui/date, or pin ' +
        "the locale ('en-GB'):\n  " +
        offenders.join('\n  '),
    ).toEqual([]);
  });

  it('server components do not call the client-only formatDate', () => {
    const serverFiles = files.filter(
      (f) => f.path.includes('apps/web/src/app/') && !/\.test\.tsx?$/.test(f.path) && !/^\s*['"]use client['"]/.test(f.text),
    );
    expect(serverFiles.length).toBeGreaterThan(3);
    const offenders = serverFiles
      .filter((f) => /import\s*\{[^}]*\b(?:formatDate|toDate)\b[^}]*\}\s*from\s*'@repo\/ui\/date'/.test(stripComments(f.text)))
      .map((f) => f.path);
    expect(offenders, `Use <DateText> or a helper from apps/web/src/lib/dates.ts:\n  ${offenders.join('\n  ')}`).toEqual([]);
  });

  it('only packages/core/dates.ts builds a date formatter (tests excepted)', () => {
    const home = files.find((f) => f.path === FORMATTER_HOME);
    expect(home && buildsFormatter(stripComments(home.text)), 'the formatter module was not scanned or builds none').toBe(true);
    const offenders = files
      .filter((f) => f.path !== FORMATTER_HOME && !/\.test\.tsx?$/.test(f.path) && buildsFormatter(stripComments(f.text)))
      .map((f) => f.path);
    expect(offenders, `Format dates through @repo/core/dates (formatDateIn, formatFromNow):\n  ${offenders.join('\n  ')}`).toEqual([]);
  });

  it.each([
    ['new Intl.DateTimeFormat', "const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC' });", true],
    ['Intl.RelativeTimeFormat', 'new Intl . RelativeTimeFormat(locale)', true],
    ['a supportedLocalesOf check', "Intl.DateTimeFormat.supportedLocalesOf('bg-BG')", false],
    ['a NumberFormat', "new Intl.NumberFormat('en-GB')", false],
  ])('the matcher: %s → %s', (_label, sample, flagged) => {
    expect(buildsFormatter(sample)).toBe(flagged);
  });
});
