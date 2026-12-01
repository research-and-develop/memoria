import type { SettingsCipher } from '@/lib/settings/secrets';

/**
 * The download PIN (plan p09 D9.6): 4 digits, sealed with the settings cipher like the gallery password
 * (D5.11), the additional data naming the gallery and the purpose, so a sealed password never opens as
 * a PIN and back. Shown to the photographer (the sharing panel), not a credential of theirs; never
 * logged or audited. React- and Next-free.
 */
export const PIN_LENGTH = 4;

export const downloadPinAad = (galleryId: string) => `gallery.${galleryId}.download-pin`;

export function sealDownloadPin(cipher: SettingsCipher, galleryId: string, pin: string): Promise<string> {
  return cipher.encrypt(pin, downloadPinAad(galleryId));
}

/** The plain PIN, or null when it will not open (another gallery's, a changed key). */
export function openDownloadPin(cipher: SettingsCipher, galleryId: string, sealed: string): Promise<string | null> {
  return cipher.decrypt(sealed, downloadPinAad(galleryId));
}

/** Exactly four ASCII digits, else null (spaces around are trimmed). */
export function parsePin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const pin = raw.trim();
  return /^[0-9]{4}$/.test(pin) ? pin : null;
}

/** Four random digits (*Generate*), uniform over 0000–9999. */
export function generatePin(): string {
  const buf = new Uint32Array(1);
  let n: number;
  do {
    crypto.getRandomValues(buf);
    n = buf[0]!;
  } while (n >= 4_294_960_000); // the largest multiple of 10,000 below 2^32: no modulo bias
  return String(n % 10_000).padStart(PIN_LENGTH, '0');
}

/** Equal strings in time independent of where they differ (the PIN route's compare). */
export function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
