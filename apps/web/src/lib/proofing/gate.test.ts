import { describe, expect, it } from 'vitest';

import { DEFAULT_GALLERY_SETTINGS } from '../galleries/gallerySettings';
import { featureOpen, visitorFeatures } from './gate';

/** Which visitor features a gallery opens (p07 D7.2, p09 D9.4): identify takes a visitor when either is. */
const settings = (proofing: boolean | null, mode: 'off' | 'web' | 'full' | 'after' | null) => ({
  proofing: { ...DEFAULT_GALLERY_SETTINGS.proofing, enabled: proofing },
  downloads: { mode },
});

describe('visitorFeatures', () => {
  it.each([
    ['a selection gallery by default: hearts, no downloads', settings(null, null), 'selection', { proofing: true, downloads: false }],
    ['a sharing gallery by default: downloads (full), no hearts', settings(null, null), 'sharing', { proofing: false, downloads: true }],
    ['a selection gallery in Web size', settings(null, 'web'), 'selection', { proofing: true, downloads: true }],
    ['a selection gallery After delivery: closed until delivered', settings(null, 'after'), 'selection', { proofing: true, downloads: false }],
    ['a sharing gallery with downloads off and proofing on', settings(true, 'off'), 'sharing', { proofing: true, downloads: false }],
    ['neither', settings(false, 'off'), 'sharing', { proofing: false, downloads: false }],
  ] as const)('%s', (_label, s, purpose, expected) => {
    expect(visitorFeatures(s, purpose)).toEqual(expected);
  });

  it.each([
    ['any', settings(null, null), 'sharing', true],
    ['any', settings(false, 'off'), 'sharing', false],
    ['proofing', settings(null, null), 'sharing', false],
    ['downloads', settings(null, null), 'sharing', true],
    ['downloads', settings(null, null), 'selection', false],
  ] as const)('featureOpen(%s) on %j %s → %s', (feature, s, purpose, open) => {
    expect(featureOpen(s, purpose, feature)).toBe(open);
  });
});
