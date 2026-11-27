import { statement } from '@repo/db/statement';
import type { Statement } from '@repo/platform/ports';

/**
 * Count one hit in `bucket`'s window and return the new count: one atomic upsert, so two concurrent
 * requests can never both read "under the limit". Import-free but for `@repo/db/statement`: worker.ts
 * imports it by path (plan p07 D7.5, guard `edge-graph`); `write.ts` re-exports it.
 */
export function hitRateLimitStatement(bucket: string, windowStart: string): Statement {
  return statement(
    `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT (bucket, window_start) DO UPDATE SET count = count + 1
     RETURNING count`,
    [bucket, windowStart],
  );
}
