import { beforeAll, describe, expect, it } from 'vitest';

import {
  ACCESS_TTL_SECONDS,
  CONTINUE_TTL_SECONDS,
  DOWNLOAD_TTL_SECONDS,
  continueCandidate,
  downloadCookieName,
  PREVIEW_TTL_SECONDS,
  accessCookieName,
  deriveGalleryKeys,
  mintVisitorCookie,
  proofCookieName,
  setCookieHeader,
  signAccessCookie,
  signPreviewToken,
  signContinueToken,
  signDownloadCookie,
  signProofCookie,
  verifyAccessCookie,
  verifyContinueToken,
  verifyDownloadCookie,
  verifyPreviewToken,
  verifyProofCookie,
  verifyVisitorCookie,
  type GalleryKeys,
} from './access';

const A = '9a11e700-0000-4000-8000-000000000001';
const B = '9a11e700-0000-4000-8000-000000000002';
const NOW = new Date('2026-11-19T10:00:00.000Z');
const later = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

let keys: GalleryKeys;
beforeAll(async () => {
  keys = await deriveGalleryKeys(new Uint8Array(32).fill(7));
});

describe('the access cookie', () => {
  const access = (over: Partial<{ galleryId: string; passwordVersion: number; now: Date }> = {}) => ({ galleryId: A, passwordVersion: 3, now: NOW, ...over });

  it('verifies for its gallery and password version until it expires', async () => {
    const cookie = await signAccessCookie(keys.access, access());
    expect(cookie).toMatch(/^v1\.3\.\d+\.[A-Za-z0-9_-]{43}$/);
    expect(await verifyAccessCookie(keys.access, cookie, access({ now: later(ACCESS_TTL_SECONDS - 1) }))).toBe(true);
    expect(await verifyAccessCookie(keys.access, cookie, access({ now: later(ACCESS_TTL_SECONDS) }))).toBe(false);
  });

  it("refuses gallery A's cookie for gallery B (same version and expiry)", async () => {
    const cookie = await signAccessCookie(keys.access, access());
    expect(await verifyAccessCookie(keys.access, cookie, access({ galleryId: B }))).toBe(false);
  });

  it('refuses an old password version (a password change ends every cookie)', async () => {
    const cookie = await signAccessCookie(keys.access, access());
    expect(await verifyAccessCookie(keys.access, cookie, access({ passwordVersion: 4 }))).toBe(false);
  });

  it('refuses a tampered MAC, version or expiry', async () => {
    const cookie = await signAccessCookie(keys.access, access());
    const [v, version, expiry, mac] = cookie.split('.') as [string, string, string, string];
    const flipped = `${mac.slice(0, -2)}${mac.endsWith('AA') ? 'AB' : 'AA'}`;
    expect(await verifyAccessCookie(keys.access, `${v}.${version}.${expiry}.${flipped}`, access())).toBe(false);
    expect(await verifyAccessCookie(keys.access, `${v}.${version}.${Number(expiry) + 1000}.${mac}`, access())).toBe(false);
  });

  it.each([null, '', 'v1', 'v2.3.9999999999.x', 'v1.3.notanumber.x', 'v1.3.0123.x', 'v1.3.1.x', 'v1.3.9999999999', 'v1.3.9999999999.mac.extra'])(
    'refuses the malformed value %j',
    async (value) => {
      expect(await verifyAccessCookie(keys.access, value, access())).toBe(false);
    },
  );

  it('is named by the first 12 hex digits of the gallery id', () => {
    expect(accessCookieName(A)).toBe('mg_9a11e7000000');
  });
});

describe('the preview token', () => {
  it('verifies for its gallery for one hour', async () => {
    const token = await signPreviewToken(keys.preview, { galleryId: A, now: NOW });
    expect(await verifyPreviewToken(keys.preview, token, { galleryId: A, now: later(PREVIEW_TTL_SECONDS - 1) })).toBe(true);
    expect(await verifyPreviewToken(keys.preview, token, { galleryId: A, now: later(PREVIEW_TTL_SECONDS) })).toBe(false);
    expect(await verifyPreviewToken(keys.preview, token, { galleryId: B, now: NOW })).toBe(false);
  });

  it.each([null, '', '123', 'x.y', '1.a.b'])('refuses the malformed value %j', async (value) => {
    expect(await verifyPreviewToken(keys.preview, value, { galleryId: A, now: NOW })).toBe(false);
  });
});

describe('the keys are separate (HKDF infos)', () => {
  it('an access MAC is no preview token, and a preview MAC no access cookie', async () => {
    // The same expiry under the other key: the message prefix and the key both differ.
    const cookie = await signAccessCookie(keys.access, { galleryId: A, passwordVersion: 1, now: NOW });
    const [, , expiry, accessMac] = cookie.split('.');
    expect(await verifyPreviewToken(keys.preview, `${expiry}.${accessMac}`, { galleryId: A, now: NOW })).toBe(false);
    const token = await signPreviewToken(keys.preview, { galleryId: A, now: NOW });
    const [previewExpiry, previewMac] = token.split('.');
    expect(await verifyAccessCookie(keys.access, `v1.1.${previewExpiry}.${previewMac}`, { galleryId: A, passwordVersion: 1, now: NOW })).toBe(false);
  });

  it('a cookie signed with another secret does not verify', async () => {
    const other = await deriveGalleryKeys(new Uint8Array(32).fill(8));
    const cookie = await signAccessCookie(other.access, { galleryId: A, passwordVersion: 1, now: NOW });
    expect(await verifyAccessCookie(keys.access, cookie, { galleryId: A, passwordVersion: 1, now: NOW })).toBe(false);
  });

  it('the five derived keys sign differently', async () => {
    const data = new TextEncoder().encode('same message');
    const sigs = await Promise.all(
      [keys.access, keys.preview, keys.visitor, keys.proof, keys.download].map(async (k) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', k, data))))),
    );
    expect(new Set(sigs).size).toBe(5);
  });
});

describe('the visitor cookie', () => {
  it('mints a random id that verifies', async () => {
    const one = await mintVisitorCookie(keys.visitor);
    const two = await mintVisitorCookie(keys.visitor);
    expect(one).toMatch(/^v1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);
    expect(one).not.toBe(two);
    expect(await verifyVisitorCookie(keys.visitor, one)).toBe(one.split('.')[1]);
  });

  it.each([null, '', 'v1.abc.def', 'v2.x.y'])('refuses %j', async (value) => {
    expect(await verifyVisitorCookie(keys.visitor, value)).toBeNull();
  });

  it('refuses a tampered id', async () => {
    const [v, id, mac] = (await mintVisitorCookie(keys.visitor)).split('.') as [string, string, string];
    const other = `${id.slice(0, -1)}${id.endsWith('A') ? 'Q' : 'A'}`;
    expect(await verifyVisitorCookie(keys.visitor, `${v}.${other}.${mac}`)).toBeNull();
  });
});

describe('setCookieHeader', () => {
  it.each([
    [true, 'mv=x; Path=/; Max-Age=60; HttpOnly; SameSite=Lax; Secure'],
    [false, 'mv=x; Path=/; Max-Age=60; HttpOnly; SameSite=Lax'],
  ])('secure=%s → %s', (secure, header) => {
    expect(setCookieHeader('mv', 'x', { maxAge: 60, secure })).toBe(header);
  });
});

describe('the proofing cookie (plan p07 D7.4)', () => {
  const V = '0b5a29ce-2e47-4085-9e66-d2ec04debf13';

  it('verifies for its gallery and returns the visitor id', async () => {
    const cookie = await signProofCookie(keys.proof, { galleryId: A, visitorId: V });
    expect(cookie).toMatch(/^v1\.[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(await verifyProofCookie(keys.proof, cookie, { galleryId: A })).toBe(V);
  });

  it("refuses gallery A's cookie for gallery B, and under another key", async () => {
    const cookie = await signProofCookie(keys.proof, { galleryId: A, visitorId: V });
    expect(await verifyProofCookie(keys.proof, cookie, { galleryId: B })).toBeNull();
    const other = await deriveGalleryKeys(new Uint8Array(32).fill(8));
    expect(await verifyProofCookie(other.proof, cookie, { galleryId: A })).toBeNull();
  });

  it('refuses a tampered visitor id or MAC', async () => {
    const [v, id, mac] = (await signProofCookie(keys.proof, { galleryId: A, visitorId: V })).split('.') as [string, string, string];
    const otherId = `${id.slice(0, -1)}${id.endsWith('3') ? '4' : '3'}`;
    expect(await verifyProofCookie(keys.proof, `${v}.${otherId}.${mac}`, { galleryId: A })).toBeNull();
    // A middle character: the last one carries 2 padding bits a decoder ignores.
    const flipped = `${mac.slice(0, 10)}${mac[10] === 'A' ? 'B' : 'A'}${mac.slice(11)}`;
    expect(await verifyProofCookie(keys.proof, `${v}.${id}.${flipped}`, { galleryId: A })).toBeNull();
  });

  it.each([null, '', 'v1', `v2.${V}.x`, 'v1.not-a-uuid.x', `v1.${V.toUpperCase()}.x`, `v1.${V}`, `v1.${V}.x.extra`, 'v1.' + 'a'.repeat(120)])(
    'refuses the malformed value %j',
    async (value) => {
      expect(await verifyProofCookie(keys.proof, value, { galleryId: A })).toBeNull();
    },
  );

  it('no other kind of MAC verifies as mp_, and mp_ verifies as no other kind', async () => {
    // The same message signed by the other three keys: the key alone must refuse it.
    const message = new TextEncoder().encode(`proof|v1|${A}|${V}`);
    for (const k of [keys.access, keys.preview, keys.visitor]) {
      const mac = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', k, message))))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      expect(await verifyProofCookie(keys.proof, `v1.${V}.${mac}`, { galleryId: A })).toBeNull();
    }
    const [, , proofMac] = (await signProofCookie(keys.proof, { galleryId: A, visitorId: V })).split('.');
    expect(await verifyVisitorCookie(keys.visitor, `v1.${V}.${proofMac}`)).toBeNull();
    expect(await verifyPreviewToken(keys.preview, `9999999999.${proofMac}`, { galleryId: A, now: NOW })).toBe(false);
    expect(await verifyAccessCookie(keys.access, `v1.1.9999999999.${proofMac}`, { galleryId: A, passwordVersion: 1, now: NOW })).toBe(false);
  });

  it('is named mp_ + the first 12 hex digits of the gallery id', () => {
    expect(proofCookieName(A)).toBe('mp_9a11e7000000');
    expect(proofCookieName(A)).not.toBe(accessCookieName(A));
  });
});

describe('the download cookie (plan p09 D9.6)', () => {
  const V = '0b5a29ce-2e47-4085-9e66-d2ec04debf13';
  const W = '0b5a29ce-2e47-4085-9e66-d2ec04debf14';
  const input = { galleryId: A, visitorId: V, pinVersion: 2, now: NOW };

  it('verifies for its gallery, visitor and PIN version, for 30 days', async () => {
    const cookie = await signDownloadCookie(keys.download, input);
    expect(cookie.startsWith(`v1.${V}.2.`)).toBe(true);
    expect(cookie.split('.').at(-1)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await verifyDownloadCookie(keys.download, cookie, input)).toBe(true);
    expect(await verifyDownloadCookie(keys.download, cookie, { ...input, now: later(DOWNLOAD_TTL_SECONDS - 1) })).toBe(true);
    expect(await verifyDownloadCookie(keys.download, cookie, { ...input, now: later(DOWNLOAD_TTL_SECONDS) })).toBe(false);
  });

  it.each([
    ['another gallery', { galleryId: B }],
    ['another visitor', { visitorId: W }],
    ['a changed PIN', { pinVersion: 3 }],
  ])('refuses it for %s', async (_label, over) => {
    const cookie = await signDownloadCookie(keys.download, input);
    expect(await verifyDownloadCookie(keys.download, cookie, { ...input, ...over })).toBe(false);
  });

  it('refuses a tampered expiry or MAC, and another key', async () => {
    const cookie = await signDownloadCookie(keys.download, input);
    const [v, id, version, expiry, mac] = cookie.split('.') as [string, string, string, string, string];
    expect(await verifyDownloadCookie(keys.download, `${v}.${id}.${version}.${Number(expiry) + 1}.${mac}`, input)).toBe(false);
    const flipped = `${mac.slice(0, 10)}${mac[10] === 'A' ? 'B' : 'A'}${mac.slice(11)}`;
    expect(await verifyDownloadCookie(keys.download, `${v}.${id}.${version}.${expiry}.${flipped}`, input)).toBe(false);
    for (const k of [keys.access, keys.preview, keys.visitor, keys.proof]) {
      expect(await verifyDownloadCookie(k, cookie, input)).toBe(false);
    }
  });

  it.each([null, '', 'v1', `v1.${V}.2`, `v2.${V}.2.9999999999.x`, `v1.${V}.2.9999999999.x.extra`, 'v1.' + 'a'.repeat(160)])('refuses the malformed value %j', async (value) => {
    expect(await verifyDownloadCookie(keys.download, value, input)).toBe(false);
  });

  it('is named mk_ + the first 12 hex digits of the gallery id', () => {
    expect(downloadCookieName(A)).toBe('mk_9a11e7000000');
  });
});

describe('the continue token (plan p07 D7.16)', () => {
  const V = '0b5a29ce-2e47-4085-9e66-d2ec04debf13';

  it('carries the visitor id, verifies for its gallery for 7 days', async () => {
    const token = await signContinueToken(keys.proof, { galleryId: A, visitorId: V, now: NOW });
    expect(token.startsWith(`${V}.`)).toBe(true);
    expect(continueCandidate(token)).toBe(V);
    expect(await verifyContinueToken(keys.proof, token, { galleryId: A, now: NOW })).toBe(V);
    expect(await verifyContinueToken(keys.proof, token, { galleryId: A, now: later(CONTINUE_TTL_SECONDS - 1) })).toBe(V);
    expect(await verifyContinueToken(keys.proof, token, { galleryId: A, now: later(CONTINUE_TTL_SECONDS) })).toBeNull();
  });

  it("refuses another gallery's, another visitor's (the id swapped), a tampered MAC, another key", async () => {
    const token = await signContinueToken(keys.proof, { galleryId: A, visitorId: V, now: NOW });
    expect(await verifyContinueToken(keys.proof, token, { galleryId: B, now: NOW })).toBeNull();
    const [, expiry, mac] = token.split('.') as [string, string, string];
    expect(await verifyContinueToken(keys.proof, `0b5a29ce-2e47-4085-9e66-d2ec04debf14.${expiry}.${mac}`, { galleryId: A, now: NOW })).toBeNull();
    const flipped = `${mac.slice(0, 10)}${mac[10] === 'A' ? 'B' : 'A'}${mac.slice(11)}`;
    expect(await verifyContinueToken(keys.proof, `${V}.${expiry}.${flipped}`, { galleryId: A, now: NOW })).toBeNull();
    for (const k of [keys.access, keys.preview, keys.visitor, keys.download]) expect(await verifyContinueToken(k, token, { galleryId: A, now: NOW })).toBeNull();
    // A proofing cookie's MAC is no continue token, and back.
    const cookie = await signProofCookie(keys.proof, { galleryId: A, visitorId: V });
    expect(await verifyContinueToken(keys.proof, `${V}.9999999999.${cookie.split('.')[2]}`, { galleryId: A, now: NOW })).toBeNull();
  });

  it.each([null, '', 'x', `${V.toUpperCase()}.1.x`, `${V}`, `${V}.1`, `${V}.9999999999.x.extra`, 'a'.repeat(200)])('refuses the malformed %j', async (value) => {
    expect(await verifyContinueToken(keys.proof, value, { galleryId: A, now: NOW })).toBeNull();
  });
});
