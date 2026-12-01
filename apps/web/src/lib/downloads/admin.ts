import 'server-only';

import type { Options } from '@repo/db/client';

import { listGalleryDownloadEvents, DOWNLOAD_EVENTS_PAGE, type DownloadEventCursor, type DownloadKind } from '@/lib/db/queries/download_events';
import { requireGallery } from '@/lib/galleries/galleries';
import { visitorLabel } from '@/lib/proofing/label';

/** One row of the manager's *Downloads* tab (plan p09 D9.11). Admin only: names and emails are never logged. */
export type DownloadEventView = {
  id: string;
  /** Name, else email, else *Guest N* (p07 D7.23). */
  visitor: string;
  /** The email, shown under a name (null when it is the label or was not given). */
  email: string | null;
  kind: DownloadKind;
  size: 'web' | 'full';
  /** The set of a *Download set*; null otherwise, or when the set was deleted since. */
  setName: string | null;
  photos: number;
  /** The originals' bytes (full size); 0 for web size, whose size is not stored. */
  bytes: number;
  createdAt: string;
  /** The last request of the action (a ZIP takes several). */
  updatedAt: string;
};

/** `created_at|id` of the page's last row, or a bad cursor (null). */
const CURSOR_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|([0-9a-f-]{36})$/;
export function parseDownloadsCursor(raw: string): DownloadEventCursor | null {
  const m = CURSOR_RE.exec(raw);
  return m ? { createdAt: m[1]!, id: m[2]! } : null;
}

/** A page of the tab, newest first (50, `ix_download_events_gallery`); 404 for a missing or deleted gallery. */
export async function listDownloads(galleryId: string, cursor: DownloadEventCursor | null, opts?: Options): Promise<{ events: DownloadEventView[]; next: string | null }> {
  await requireGallery(galleryId, opts);
  const rows = await listGalleryDownloadEvents({ galleryId, cursor }, opts);
  const page = rows.slice(0, DOWNLOAD_EVENTS_PAGE);
  const last = rows.length > DOWNLOAD_EVENTS_PAGE ? page[page.length - 1] : undefined;
  return {
    events: page.map((r) => {
      const visitor = visitorLabel({ name: r.visitor_name, email: r.visitor_email, guestNo: r.guest_no });
      return {
        id: r.id,
        visitor,
        email: r.visitor_email && r.visitor_email !== visitor ? r.visitor_email : null,
        kind: r.kind,
        size: r.size,
        setName: r.set_name,
        photos: r.photo_count,
        bytes: r.bytes,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    }),
    next: last ? `${last.created_at}|${last.id}` : null,
  };
}
