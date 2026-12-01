/** Must match the CHECKs of migration 0009. */
export const DOWNLOAD_KINDS = ['single', 'set', 'all', 'favourites'] as const;
export type DownloadKind = (typeof DOWNLOAD_KINDS)[number];
export const DOWNLOAD_SIZES = ['web', 'full'] as const;
export type DownloadEventSize = (typeof DOWNLOAD_SIZES)[number];

/**
 * Mirrors `download_events` (plan p09 D9.7): one row per download ACTION (the browser's uuid), upserted
 * by every URL request of that action, so a ZIP of 800 photos is one row with its count and bytes.
 */
export type DownloadEventRow = {
  id: string;
  gallery_id: string;
  visitor_id: string;
  kind: DownloadKind;
  size: DownloadEventSize;
  set_id: string | null;
  photo_count: number;
  bytes: number;
  created_at: string;
  updated_at: string;
};

export const DOWNLOAD_EVENT_COLUMNS = 'id, gallery_id, visitor_id, kind, size, set_id, photo_count, bytes, created_at, updated_at';
