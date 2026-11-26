/**
 * Guard: no `dark` Button in a client gallery (plan p06 T6.7; Phase 4 M1's finding).
 *
 * The `dark` variant is `bg-ink text-inverse`. In a dark gallery `ink` is light while `inverse` stays
 * white (or near-black under a light accent): about 1.1:1, unreadable. Gallery screens use
 * `primary`, `secondary`, `ghost` and `scrim` (packages/ui/button.tsx). This scans
 * `apps/web/src/components/gallery/**` for `variant="dark"`, `variant={'dark'}` and `variant: 'dark'`.
 */
import { describe, expect, it } from 'vitest';

import { readSourceFiles, stripComments } from '@repo/core/testing/sourceIndex';

const DARK_VARIANT_RE = /\bvariant\s*(?:=\s*\{?\s*|:\s*)(['"`])dark\1/g;

function offenders(text: string): number[] {
  const clean = stripComments(text);
  return [...clean.matchAll(DARK_VARIANT_RE)].map((m) => clean.slice(0, m.index ?? 0).split('\n').length);
}

describe('no dark Button in a client gallery', () => {
  const files = readSourceFiles({ roots: ['apps/web/src/components/gallery'], extensions: ['.ts', '.tsx'] }).filter((f) => !/\.test\.tsx?$/.test(f.path));

  it('scans the gallery components', () => {
    expect(files.length).toBeGreaterThan(3);
  });

  it.each([
    ['<Button variant="dark">', [1]],
    ["<Button variant={'dark'}>", [1]],
    ["buttonClassName({ variant: 'dark' })", [1]],
    ['<Button variant="secondary">\n<Button variant = "dark" />', [2]],
    ['<Button variant="scrim">', []],
    ['<Button variant="darker">', []],
    ['// variant="dark" in a comment', []],
  ])('matcher: %j → lines %j', (sample, lines) => {
    expect(offenders(sample)).toEqual(lines);
  });

  it('finds none', () => {
    const found = files.flatMap((f) => offenders(f.text).map((line) => `${f.path}:${line}`));
    expect(found, 'Use primary, secondary, ghost or scrim in a gallery:\n  ' + found.join('\n  ')).toEqual([]);
  });
});
