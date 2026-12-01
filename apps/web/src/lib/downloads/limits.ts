/**
 * The rate rules of `POST /g/<slug>/download` (plan p09, *Errors and limits*): 120 requests an hour per
 * visitor and 600 an hour per IP (an 800-photo ZIP is 20 requests). IMPORT-FREE: `worker.ts` counts them in
 * `rate_limits`, in the batch that also writes the event (D9.5). The shape is `RateRule`
 * (lib/security/rateLimit.ts); the window is `visitorWindowStart` (lib/proofing/limits.ts), pinned equal
 * to Next's `windowStart`.
 */
export type DownloadRateRule = { bucket: string; limit: number; windowSeconds: number };

export const DOWNLOAD_VISITOR_LIMIT = 120;
export const DOWNLOAD_IP_LIMIT = 600;
const HOUR = 3600;

/** Per visitor (a UUID; never a name or an address). */
export function downloadVisitorRule(visitorId: string): DownloadRateRule {
  return { bucket: `downloads:visitor:${visitorId}`, limit: DOWNLOAD_VISITOR_LIMIT, windowSeconds: HOUR };
}

/** Per IP: `ipKey` is `ipHash(ip, salt, now)` (a day-salted HMAC, never the address). */
export function downloadIpRule(ipKey: string): DownloadRateRule {
  return { bucket: `downloads:ip:${ipKey}`, limit: DOWNLOAD_IP_LIMIT, windowSeconds: HOUR };
}

/**
 * The PIN's brute-force limits (plan p09 D9.6, open question 7): only WRONG PINs count; once either is
 * reached, even the right PIN is refused (429 `PIN_LOCKED`) until its window passes. 5 an hour per IP;
 * 20 a day per gallery, across all IPs, so a botnet guesses no faster (≈ 250 days for 4 digits).
 */
export const PIN_IP_LIMIT = 5;
export const PIN_GALLERY_LIMIT = 20;

export function pinIpRule(ipKey: string): DownloadRateRule {
  return { bucket: `downloads:pin-ip:${ipKey}`, limit: PIN_IP_LIMIT, windowSeconds: HOUR };
}

export function pinGalleryRule(galleryId: string): DownloadRateRule {
  return { bucket: `downloads:pin-gallery:${galleryId}`, limit: PIN_GALLERY_LIMIT, windowSeconds: 24 * HOUR };
}
