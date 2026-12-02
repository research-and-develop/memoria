import type { Statement } from '@repo/db/client';

import { conditionalAuditStatement } from '@/lib/db/queries/audit_log/write';
import { switchProcessingStatement } from '@/lib/db/queries/galleries/write';

import type { Processing } from './gallerySettings';
import { newRev } from './keys';

/**
 * Switch a gallery's processing profile (plan p05 M5, T5.15, D5.31): the Processing card, and Phase 8's
 * delivery (the sharing profile, purpose `sharing`). Builders only, for the caller's batch: the switch,
 * then its audit row only if it changed the gallery. The profile gets a NEW `id`, so every photo made
 * before is stale until reprocessed; nothing already made changes here. The audit names no profile value.
 *
 * Relay-safe (query modules and `keys.ts` only), though only Next routes call it today.
 */
export function switchProcessingStatements(input: {
  galleryId: string;
  profile: Omit<Processing, 'id'>;
  purpose?: 'selection' | 'sharing';
  now: Date;
}): { profileId: string; statements: Statement[] } {
  const profileId = newRev();
  const profile: Processing = { id: profileId, ...stripId(input.profile) };
  return {
    profileId,
    statements: [
      switchProcessingStatement({ id: input.galleryId, profile, purpose: input.purpose ?? null, now: input.now.toISOString() }),
      conditionalAuditStatement(
        {
          action: 'update',
          entity: 'galleries',
          entityId: input.galleryId,
          summary: 'Changed the processing profile',
          details: { event: 'processing', ...(input.purpose ? { purpose: input.purpose } : {}) },
        },
        'changes() > 0',
        [],
      ),
    ],
  };
}

/** A caller passing a whole `Processing` (with its old id) still gets a new one. */
function stripId(profile: Omit<Processing, 'id'> & { id?: unknown }): Omit<Processing, 'id'> {
  const { display, thumb, watermark, ext } = profile;
  return { display, thumb, watermark, ext };
}
