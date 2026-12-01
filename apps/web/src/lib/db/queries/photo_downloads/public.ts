import { statement } from '@repo/db/statement';
import type { Statement } from '@repo/platform/ports';

/**
 * The per-photo download counter (plan p09 D9.7, open question 5: single downloads only), for
 * `worker.ts`'s download route. EDGE-SAFE; imported BY PATH. One upsert per photo of `page` (the same
 * read the batch answers with), written only `WHERE guard` holds (the rate limits).
 */
export function upsertPhotoDownloadsStatement(input: { now: string; page: Statement; guard: Statement }): Statement {
  return statement(
    `INSERT INTO photo_downloads (photo_id, gallery_id, count, last_at)
     SELECT page.id, page.gallery_id, 1, ? FROM (${input.page.sql}) AS page
     WHERE ${input.guard.sql}
     ON CONFLICT (photo_id) DO UPDATE SET count = photo_downloads.count + 1, last_at = excluded.last_at`,
    [input.now, ...input.page.params, ...input.guard.params],
  );
}
