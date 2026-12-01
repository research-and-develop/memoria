import 'server-only';

import { AppError } from '@repo/core/error';
import { type Options } from '@repo/db/client';
import { logger } from '@repo/logger';

import { getDownloadPinSealed } from '@/lib/db/queries/galleries';
import { DOWNLOAD_TTL_SECONDS, signDownloadCookie, type GalleryKeys } from '@/lib/edge/gallery/access';
import { hitRateLimits, isOverLimit, windowStart } from '@/lib/security/rateLimit';
import { settingsCipher } from '@/lib/settings/secrets';

import { pinGalleryRule, pinIpRule, type DownloadRateRule } from './limits';
import { openDownloadPin, sameSecret } from './pin';

/**
 * One PIN attempt (plan p09 D9.6), after `requireVisitor`: the lockout first (checked, not counted: a
 * locked state refuses even the right PIN), then the sealed PIN opened and compared in constant time;
 * a wrong one is counted per IP and per gallery; the right one yields the `mk_` cookie for this gallery,
 * visitor and PIN version (30 days). The PIN is never logged or returned.
 */
export type PinAttempt =
  | { kind: 'ok'; cookie: string; maxAge: number }
  | { kind: 'wrong' }
  | { kind: 'locked'; retryAfterSeconds: number }
  | { kind: 'no-pin' };

function retryAfter(rules: readonly DownloadRateRule[], now: Date): number {
  const ends = rules.map((r) => Date.parse(windowStart(now, r.windowSeconds)) + r.windowSeconds * 1000);
  return Math.max(1, Math.ceil((Math.max(...ends) - now.getTime()) / 1000));
}

export async function attemptDownloadPin(
  input: {
    gallery: { id: string; has_download_pin: boolean; download_pin_version: number };
    visitorId: string;
    pin: string;
    ipKey: string;
    keys: GalleryKeys;
    settingsKey: Uint8Array | null;
    now: Date;
  },
  opts?: Options,
): Promise<PinAttempt> {
  const { gallery, now } = input;
  if (!gallery.has_download_pin) return { kind: 'no-pin' };
  const rules = [pinIpRule(input.ipKey), pinGalleryRule(gallery.id)];
  const over = [];
  for (const rule of rules) if (await isOverLimit(rule, { ...opts, now })) over.push(rule);
  if (over.length) return { kind: 'locked', retryAfterSeconds: retryAfter(over, now) };

  if (!input.settingsKey) throw new AppError('Settings key missing', 'GALLERY_UNAVAILABLE', { status: 503, message: 'Downloads are not available right now.' });
  const sealed = await getDownloadPinSealed(gallery.id, opts);
  const plain = sealed ? await openDownloadPin(await settingsCipher(input.settingsKey), gallery.id, sealed) : null;
  if (plain === null) {
    logger.error({ event: 'download_pin_unreadable', galleryId: gallery.id });
    throw new AppError('Download PIN unreadable', 'GALLERY_UNAVAILABLE', { status: 503, message: 'Downloads are not available right now.' });
  }
  if (!sameSecret(input.pin, plain)) {
    // Counted only when wrong. The attempt that reaches a limit is answered as wrong; the next is locked.
    await hitRateLimits(rules, { ...opts, now });
    logger.info({ event: 'download_pin_wrong', galleryId: gallery.id });
    return { kind: 'wrong' };
  }
  const cookie = await signDownloadCookie(input.keys.download, { galleryId: gallery.id, visitorId: input.visitorId, pinVersion: gallery.download_pin_version, now });
  logger.info({ event: 'download_pin_opened', galleryId: gallery.id });
  return { kind: 'ok', cookie, maxAge: DOWNLOAD_TTL_SECONDS };
}
