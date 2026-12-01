import { statement } from '@repo/db/statement';
import type { Statement } from '@repo/platform/ports';

/**
 * The download event's upsert (plan p09 D9.7), for `worker.ts`'s download route. EDGE-SAFE (only
 * `@repo/db/statement` and type imports); imported BY PATH, never through the barrel. Guard: `edge-graph`.
 *
 * One row per action (the browser's uuid): each request of a ZIP adds its page's photo count and bytes.
 * The counts come from `page`, the SAME read the batch answers with (photos/public.ts), and the row is
 * written only `WHERE guard` holds (the rate limits, counted earlier in the batch) and the page is not
 * empty. A reused id of another visitor or gallery changes nothing (the conflict's `WHERE`). Bytes are the
 * originals' for `full`; a web copy's size is not stored, so `web` adds 0.
 */
export type DownloadEventInput = {
  id: string;
  galleryId: string;
  visitorId: string;
  kind: 'single' | 'set' | 'all' | 'favourites';
  size: 'web' | 'full';
  setId: string | null;
  now: string;
  /** A SELECT of the request's photos with an `original_bytes` column. */
  page: Statement;
  /** A condition (no `WHERE`): the rate limits. */
  guard: Statement;
};

export function upsertDownloadEventStatement(input: DownloadEventInput): Statement {
  const bytes = input.size === 'full' ? 'coalesce(sum(page.original_bytes), 0)' : '0';
  return statement(
    `INSERT INTO download_events (id, gallery_id, visitor_id, kind, size, set_id, photo_count, bytes, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, agg.n, agg.total, ?, ?
     FROM (SELECT count(*) AS n, ${bytes} AS total FROM (${input.page.sql}) AS page) AS agg
     WHERE agg.n > 0 AND ${input.guard.sql}
     ON CONFLICT (id) DO UPDATE SET
       photo_count = download_events.photo_count + excluded.photo_count,
       bytes = download_events.bytes + excluded.bytes,
       updated_at = excluded.updated_at
     WHERE download_events.visitor_id = excluded.visitor_id AND download_events.gallery_id = excluded.gallery_id`,
    [input.id, input.galleryId, input.visitorId, input.kind, input.size, input.setId, input.now, input.now, ...input.page.params, ...input.guard.params],
  );
}
