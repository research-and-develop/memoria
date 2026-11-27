import 'server-only';

import type { Options } from '@repo/db/client';

import { listVisitorSelections } from '@/lib/db/queries/favorite_lists';
import { listGalleryVisitors, VISITOR_LIST_LIMIT } from '@/lib/db/queries/visitors';
import { requireGallery } from '@/lib/galleries/galleries';
import { proofingOn } from '@/lib/galleries/gallerySettings';

import { visitorLabel } from './label';

/** Where a visitor's selection stands (D7.9): sent, sent then reopened by the client, or not sent yet. */
export type SelectionStatus = 'submitted' | 'reopened' | 'choosing';

/** One row of the Proofing card (plan p07 D7.19). Admin only: the name and email are never logged. */
export type ProofingVisitor = {
  id: string;
  /** Name, else email, else *Guest N* (D7.23). */
  label: string;
  /** The email, shown under a name (null when it is the label or was not given). */
  email: string | null;
  /** Visible photos in the favourites list. */
  photos: number;
  status: SelectionStatus;
  /** The last submit (also while reopened, D7.9). */
  submittedAt: string | null;
  note: string | null;
  createdAt: string;
};

export type ProofingOverview = {
  on: boolean;
  included: number | null;
  visitors: ProofingVisitor[];
  /** At most 200 are listed, newest first (D7.19). */
  more: boolean;
};

export function selectionStatus(row: { submitted_at: string | null; reopened_at: string | null }): SelectionStatus {
  if (row.submitted_at) return 'submitted';
  return row.reopened_at ? 'reopened' : 'choosing';
}

/** The Proofing card (`GET /api/admin/galleries/[id]/proofing`): two bounded reads, merged by visitor id. */
export async function proofingOverview(galleryId: string, opts?: Options): Promise<ProofingOverview> {
  const gallery = await requireGallery(galleryId, opts);
  const [visitors, selections] = await Promise.all([listGalleryVisitors(galleryId, opts), listVisitorSelections(galleryId, opts)]);
  const byVisitor = new Map(selections.map((s) => [s.visitor_id, s]));
  return {
    on: proofingOn(gallery.settingsParsed, gallery.purpose),
    included: gallery.settingsParsed.proofing.included,
    more: visitors.length >= VISITOR_LIST_LIMIT,
    visitors: visitors.map((v) => {
      const s = byVisitor.get(v.id);
      return {
        id: v.id,
        label: visitorLabel({ name: v.name, email: v.email, guestNo: v.guest_no }),
        email: v.name ? v.email : null,
        photos: s?.photos ?? 0,
        status: s ? selectionStatus(s) : 'choosing',
        submittedAt: s?.submitted_at ?? s?.last_submitted_at ?? null,
        note: s?.note ?? null,
        createdAt: v.created_at,
      };
    }),
  };
}
