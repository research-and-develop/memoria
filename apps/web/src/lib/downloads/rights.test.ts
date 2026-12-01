import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { allowedSizes, downloadRights, type RightsGallery, type RightsMode } from './rights';

const MODES: RightsMode[] = ['off', 'web', 'full', 'after'];
const gallery = (over: Partial<RightsGallery> = {}): RightsGallery => ({ status: 'published', deleted: false, purpose: 'sharing', mode: 'full', hasPin: false, ...over });
const OK = { accessOk: true, pinOk: false };

describe('downloadRights (plan p09 D9.2)', () => {
  it('imports nothing (worker.ts, Next and the browser reach it)', () => {
    const source = readFileSync(new URL('./rights.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
  });

  it.each([
    ['off', 'selection', []],
    ['off', 'sharing', []],
    ['web', 'selection', ['web']],
    ['web', 'sharing', ['web']],
    ['full', 'selection', ['web']],
    ['full', 'sharing', ['web', 'full']],
    ['after', 'selection', []],
    ['after', 'sharing', ['web', 'full']],
  ] as const)('mode %s on a %s gallery → %j', (mode, purpose, sizes) => {
    expect(allowedSizes(mode, purpose)).toEqual(sizes);
    expect(downloadRights(gallery({ mode, purpose }), OK).sizes).toEqual(sizes);
  });

  it('a selection gallery never yields full resolution, in any mode, PIN or not', () => {
    for (const mode of MODES) {
      for (const hasPin of [false, true]) {
        for (const pinOk of [false, true]) {
          expect(downloadRights(gallery({ purpose: 'selection', mode, hasPin }), { accessOk: true, pinOk }).sizes).not.toContain('full');
        }
      }
    }
  });

  it.each([
    ['a draft', gallery({ status: 'draft' }), OK],
    ['a deleted gallery', gallery({ deleted: true }), OK],
    ['an expired gallery', gallery({ expired: true }), OK],
    ['no access (a password gallery without its cookie)', gallery(), { accessOk: false, pinOk: true }],
  ])('%s → nothing, and nothing asked', (_label, g, ctx) => {
    expect(downloadRights({ ...g, hasPin: true }, { ...ctx, identityOk: false })).toEqual({ sizes: [], needPin: false, needIdentity: false });
  });

  it('a PIN is needed until the mk_ cookie is valid; identity only when the caller says it is missing', () => {
    expect(downloadRights(gallery({ hasPin: true }), { accessOk: true, pinOk: false })).toMatchObject({ needPin: true, needIdentity: false });
    expect(downloadRights(gallery({ hasPin: true }), { accessOk: true, pinOk: true }).needPin).toBe(false);
    expect(downloadRights(gallery(), { accessOk: true, pinOk: false, identityOk: false }).needIdentity).toBe(true);
    expect(downloadRights(gallery(), { accessOk: true, pinOk: false, identityOk: true }).needIdentity).toBe(false);
    // Nothing to download: nothing is asked either.
    expect(downloadRights(gallery({ mode: 'off', hasPin: true }), { accessOk: true, pinOk: false, identityOk: false })).toEqual({ sizes: [], needPin: false, needIdentity: false });
  });
});
