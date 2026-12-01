import { all, statement, type Options } from '@repo/db/client';

import { GUEST_NO } from '../visitors/read';

import { DOWNLOAD_EVENT_COLUMNS, type DownloadEventRow } from './types';

/** The *Downloads* tab's page (plan p09 D9.11). */
export const DOWNLOAD_EVENTS_PAGE = 50;

/** Where a page ends: the last row's `created_at` and id (newest first, ties by id). */
export type DownloadEventCursor = { createdAt: string; id: string };

/** An event as the studio lists it: who (the visitor's name, email and *Guest N*) and the set's name. */
export type DownloadEventListRow = DownloadEventRow & {
  visitor_name: string | null;
  visitor_email: string | null;
  guest_no: number | null;
  set_name: string | null;
};

const COLUMNS = DOWNLOAD_EVENT_COLUMNS.split(', ')
  .map((c) => `e.${c}`)
  .join(', ');

/**
 * A gallery's download events, newest first, after `cursor`, through `ix_download_events_gallery`:
 * at most `limit` + 1 rows (the extra one says there is more). The visitor always exists (the FK); a
 * deleted set reads as null.
 */
export function listGalleryDownloadEvents(
  input: { galleryId: string; cursor: DownloadEventCursor | null; limit?: number },
  opts?: Options,
): Promise<DownloadEventListRow[]> {
  const limit = input.limit ?? DOWNLOAD_EVENTS_PAGE;
  const after = input.cursor ? ' AND (e.created_at < ? OR (e.created_at = ? AND e.id < ?))' : '';
  const params = input.cursor ? [input.galleryId, input.cursor.createdAt, input.cursor.createdAt, input.cursor.id, limit + 1] : [input.galleryId, limit + 1];
  return all<DownloadEventListRow>(
    statement(
      `SELECT ${COLUMNS}, v.name AS visitor_name, v.email AS visitor_email, ${GUEST_NO}, s.name AS set_name
  FROM download_events e
  JOIN visitors v ON v.id = e.visitor_id AND v.gallery_id = e.gallery_id
  LEFT JOIN photo_sets s ON s.id = e.set_id AND s.gallery_id = e.gallery_id
  WHERE e.gallery_id = ?${after}
  ORDER BY e.created_at DESC, e.id DESC LIMIT ?`,
      params,
    ),
    opts,
  );
}
