import { statement, type Statement } from '@repo/db/client';

import type { VisitorInsert } from './types';

/**
 * A visitor (identify, D7.3): only into a PUBLISHED, not deleted gallery (a draft opened by a preview
 * link creates no visitor). Changes 0 rows otherwise; the system lists of the same batch then insert
 * nothing either (`insertSystemListsStatement` reads this row).
 */
export function insertVisitorStatement(v: VisitorInsert): Statement {
  return statement(
    `INSERT INTO visitors (id, gallery_id, mv_id, name, email, created_at, updated_at)
  SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM galleries WHERE id = ? AND status = 'published' AND deleted_at IS NULL)`,
    [v.id, v.galleryId, v.mvId, v.name, v.email, v.now, v.now, v.galleryId],
  );
}

/**
 * What the gallery now asks and the row lacks (D7.23, `PATCH …/visitor`): a given value replaces the
 * stored one, a null keeps it. Only this gallery's visitor.
 */
export function updateVisitorIdentityStatement(input: { id: string; galleryId: string; name: string | null; email: string | null; now: string }): Statement {
  return statement('UPDATE visitors SET name = coalesce(?, name), email = coalesce(?, email), updated_at = ? WHERE id = ? AND gallery_id = ?', [
    input.name,
    input.email,
    input.now,
    input.id,
    input.galleryId,
  ]);
}

/** `gallery.purge`'s last batch (D7.12), after the lists: guarded by the purge condition. */
export function deleteGalleryVisitorsStatement(input: { galleryId: string; purgeBefore: string }): Statement {
  return statement(
    'DELETE FROM visitors WHERE gallery_id = ? AND EXISTS (SELECT 1 FROM galleries WHERE id = ? AND deleted_at IS NOT NULL AND deleted_at <= ?)',
    [input.galleryId, input.galleryId, input.purgeBefore],
  );
}
