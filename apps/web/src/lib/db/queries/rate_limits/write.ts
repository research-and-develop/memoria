import { statement, type Statement } from '@repo/db/client';

export { hitRateLimitStatement } from './public';

/** Housekeeping: forget windows that started before `before` (ISO). */
export function deleteOldRateLimitsStatement(before: string): Statement {
  return statement('DELETE FROM rate_limits WHERE window_start < ?', [before]);
}
