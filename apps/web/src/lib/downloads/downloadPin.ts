import 'server-only';

import { AppError } from '@repo/core/error';
import { batch, type Options } from '@repo/db/client';
import { logger } from '@repo/logger';
import { getPlatform } from '@repo/platform/current';

import { conditionalAuditStatement } from '@/lib/db/queries/audit_log';
import { getDownloadPinSealed, getGallery, setDownloadPinStatement } from '@/lib/db/queries/galleries';
import { settingsCipher } from '@/lib/settings/secrets';

import { openDownloadPin, sealDownloadPin } from './pin';

/**
 * The studio's side of the download PIN (plan p09 D9.6, D9.11): read it for the sharing panel, set or
 * change it, remove it. Each change bumps the version (old `mk_` cookies stop) and is audited with no
 * PIN in it. Never logged.
 */
async function cipher() {
  const key = getPlatform().config().settingsKey;
  if (!key) {
    throw new AppError('Settings key missing', 'SETTINGS_KEY_MISSING', { status: 503, message: 'The server has no SETTINGS_ENCRYPTION_KEY: the installer must set it.' });
  }
  return settingsCipher(key);
}

const notFound = () => new AppError('Gallery not found', 'NOT_FOUND', { status: 404, message: 'This gallery does not exist.' });

export async function revealDownloadPin(galleryId: string, opts?: Options): Promise<string | null> {
  const gallery = await getGallery(galleryId, opts);
  if (!gallery || gallery.deleted_at) throw notFound();
  if (!gallery.has_download_pin) return null;
  const sealed = await getDownloadPinSealed(galleryId, opts);
  const plain = sealed ? await openDownloadPin(await cipher(), galleryId, sealed) : null;
  if (plain === null) {
    logger.error({ event: 'download_pin_unreadable', galleryId });
    throw new AppError('Download PIN unreadable', 'PIN_UNREADABLE', { status: 503, message: 'The saved PIN cannot be read (the server key changed): set a new one.' });
  }
  return plain;
}

/** Set, change (`pin`) or remove (`null`) the PIN; returns the new version. */
export async function setDownloadPin(galleryId: string, pin: string | null, opts?: Options): Promise<number> {
  const now = new Date().toISOString();
  const sealed = pin === null ? null : await sealDownloadPin(await cipher(), galleryId, pin);
  const [changed] = await batch(
    [
      setDownloadPinStatement({ id: galleryId, sealed, now }),
      conditionalAuditStatement(
        { action: 'update', entity: 'galleries', entityId: galleryId, summary: pin === null ? 'Removed the download PIN' : 'Set the download PIN', details: { event: 'download-pin' } },
        'changes() > 0',
        [],
      ),
    ],
    opts,
  );
  if (!changed || changed.changes === 0) throw notFound();
  const gallery = await getGallery(galleryId, opts);
  return gallery?.download_pin_version ?? 0;
}
