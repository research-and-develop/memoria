import 'server-only';

import { blobUrls } from '@repo/platform/blobUrls';
import { getPlatform } from '@repo/platform/current';

import { signPreviewToken } from '@/lib/edge/gallery/access';
import { galleryKeysFor } from '@/lib/edge/gallery/config';

import { thumbKey, type DerivativeExtension } from './keys';

/**
 * The studio's own thumbnail URLs (the manager's grid, the galleries list's covers).
 * - A public gallery: the public media domain, or the development read route (as before).
 * - A **protected** gallery (plan p06 D6.23): its derivatives are in the private bucket, so the same
 *   `/g/<slug>/i/…` URLs the client uses, with a **preview token** (1 hour, minted once per gallery per
 *   list request) that the image route accepts at any status. No keys (`SETTINGS_ENCRYPTION_KEY`
 *   missing) → null: the placeholder colour shows. A deleted gallery's images are not served.
 */
export type ThumbGallery = { id: string; slug: string; delivery: 'public' | 'protected' };
export type ThumbPhoto = { id: string; rev: string; ext: DerivativeExtension };

export function adminThumbs(): (gallery: ThumbGallery, photo: ThumbPhoto) => Promise<string | null> {
  const config = getPlatform().config();
  const urls = blobUrls(config);
  let keys: ReturnType<typeof galleryKeysFor> | null = null;
  const tokens = new Map<string, Promise<string | null>>();
  const tokenFor = (galleryId: string) => {
    let token = tokens.get(galleryId);
    if (!token) {
      keys ??= galleryKeysFor(config.settingsKey);
      token = keys.then((k) => (k ? signPreviewToken(k.preview, { galleryId, now: new Date() }) : null));
      tokens.set(galleryId, token);
    }
    return token;
  };
  return async (gallery, photo) => {
    if (gallery.delivery === 'protected') {
      const token = await tokenFor(gallery.id);
      return token ? `/g/${gallery.slug}/i/${photo.id}/${photo.rev}/thumb.${photo.ext}?${new URLSearchParams({ preview: token })}` : null;
    }
    const key = thumbKey(gallery.id, photo.id, photo.rev, photo.ext);
    return urls.mode === 'dev' ? urls.readUrl(key, { expiresInSeconds: 3600 }) : urls.publicUrl(key);
  };
}
