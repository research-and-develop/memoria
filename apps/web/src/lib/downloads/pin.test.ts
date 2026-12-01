import { describe, expect, it } from 'vitest';

import { settingsCipher } from '@/lib/settings/secrets';
import { sealGalleryPassword } from '@/lib/galleries/password';

import { generatePin, openDownloadPin, parsePin, sameSecret, sealDownloadPin } from './pin';

const KEY = new Uint8Array(32).fill(7);
const G1 = '00000000-0000-4000-8000-000000000001';
const G2 = '00000000-0000-4000-8000-000000000002';

describe('download PIN (plan p09 D9.6)', () => {
  it.each([
    ['4721', '4721'],
    [' 0007 ', '0007'],
    ['472', null],
    ['47210', null],
    ['47a1', null],
    ['٤٧٢١', null], // Arabic-Indic digits are not ASCII
    [4721, null],
    [null, null],
  ])('parsePin(%j) → %j', (raw, pin) => {
    expect(parsePin(raw)).toBe(pin);
  });

  it('generates four digits, and they vary', () => {
    const pins = new Set(Array.from({ length: 50 }, generatePin));
    for (const pin of pins) expect(pin).toMatch(/^[0-9]{4}$/);
    expect(pins.size).toBeGreaterThan(40);
  });

  it('seals per gallery and per purpose: another gallery’s PIN, or a gallery password, never opens as this PIN', async () => {
    const cipher = await settingsCipher(KEY);
    const sealed = await sealDownloadPin(cipher, G1, '4721');
    expect(sealed).not.toContain('4721');
    expect(await openDownloadPin(cipher, G1, sealed)).toBe('4721');
    expect(await openDownloadPin(cipher, G2, sealed)).toBeNull();
    expect(await openDownloadPin(cipher, G1, await sealGalleryPassword(cipher, G1, '4721'))).toBeNull();
  });

  it.each([
    ['4721', '4721', true],
    ['4721', '4722', false],
    ['4721', '472', false],
    ['', '', true],
  ])('sameSecret(%j, %j) → %s', (a, b, same) => {
    expect(sameSecret(a, b)).toBe(same);
  });
});
