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

/**
 * A condition (SQL with its parameters, for a `WHERE`) that holds while every rule's window is within its
 * limit, counting the hits made earlier in the SAME batch (plan p09 D9.5): the download route counts its
 * hits, then writes its event only `WHERE` this holds, so a limited request writes nothing but its hits.
 */
export function withinRateLimits(rules: readonly { bucket: string; windowStart: string; limit: number }[]): Statement {
  if (rules.length === 0) return statement('1');
  return statement(
    rules.map(() => '(SELECT coalesce(max(count), 0) FROM rate_limits WHERE bucket = ? AND window_start = ?) <= ?').join(' AND '),
    rules.flatMap((r) => [r.bucket, r.windowStart, r.limit]),
  );
}
