import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The date module (`@repo/core/dates`, plan p04 T4.11) inside workerd, the runtime of both Workers: it
 * proves the Workers' ICU data carries the month names and time zones the studio may choose, rather
 * than assuming it from Node's. The real module is bundled and run in a tiny Worker.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = `
import { formatDateIn, formatFromNow, isTimeZone, calendarDateIn } from './dates';
const LATE = '2026-11-09T23:30:00.000Z';
export default {
  fetch() {
    return Response.json({
      bgLong: formatDateIn('2026-09-14', 'dateLong', { locale: 'bg-BG', timeZone: 'Europe/Sofia' }),
      deTime: formatDateIn(LATE, 'dateTime', { locale: 'de-DE', timeZone: 'Europe/Berlin' }),
      sofiaDate: formatDateIn(LATE, 'date', { locale: 'en-GB', timeZone: 'Europe/Sofia' }),
      elLong: formatDateIn('2026-09-14', 'dateLong', { locale: 'el-GR', timeZone: 'UTC' }),
      bgAgo: formatFromNow('2026-11-09T09:00:00.000Z', { locale: 'bg-BG', timeZone: 'UTC' }, Date.parse('2026-11-09T12:00:00.000Z')),
      zones: [isTimeZone('Europe/Sofia'), isTimeZone('America/Argentina/Buenos_Aires'), isTimeZone('Mars/Olympus')],
      today: calendarDateIn('Europe/Sofia', new Date(LATE)),
      supported: Intl.DateTimeFormat.supportedLocalesOf(['en-GB', 'en-US', 'bg-BG', 'de-DE', 'fr-FR', 'es-ES', 'it-IT', 'nl-NL', 'pl-PL', 'pt-PT', 'ro-RO', 'el-GR']),
    });
  },
};
`;

let mf: Miniflare;

beforeAll(async () => {
  const bundle = await build({
    stdin: { contents: ENTRY, resolveDir: path.resolve(here, '../core'), loader: 'ts' },
    bundle: true,
    format: 'esm',
    write: false,
    logLevel: 'silent',
  });
  const script = bundle.outputFiles[0]!.text;
  mf = new Miniflare({
    workers: [
      {
        config: {
          name: 'intl',
          compatibilityDate: '2026-10-15',
          manifest: { mainModule: 'index.mjs', modules: { 'index.mjs': { type: 'esm', contents: script } } },
        },
      },
    ],
  });
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
});

describe('@repo/core/dates in workerd', () => {
  it('formats with the Workers ICU data: month names, time zones, relative time', async () => {
    const res = await mf.dispatchFetch('http://worker/');
    const out = (await res.json()) as Record<string, unknown>;
    expect(String(out.bgLong).replace(/\s*г\.$/, '')).toBe('14 септември 2026');
    expect(out.deTime).toBe('10. Nov. 2026, 00:30');
    expect(out.sofiaDate).toBe('10 Nov 2026');
    expect(out.elLong).toBe('14 Σεπτεμβρίου 2026');
    expect(out.bgAgo).toBe('преди 3 часа');
    expect(out.zones).toEqual([true, true, false]);
    expect(out.today).toBe('2026-11-10');
    expect(out.supported).toHaveLength(12);
  }, 60_000);
});
