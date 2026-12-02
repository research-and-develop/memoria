import 'server-only';

import { AppError } from '@repo/core/error';
import { batch, type Options } from '@repo/db/client';

import { conditionalAuditStatement } from '@/lib/db/queries/audit_log';
import { listVisitorSelections } from '@/lib/db/queries/favorite_lists';
import { deleteNoteStatement, insertStudioReplyStatement, listPhotoNotes, markPhotoNotesReadStatement } from '@/lib/db/queries/photo_comments';
import { listPhotoRetouch } from '@/lib/db/queries/retouch_requests';
import { listGalleryVisitors, listPhotoVisitors, VISITOR_LIST_LIMIT } from '@/lib/db/queries/visitors';
import { requireGallery } from '@/lib/galleries/galleries';
import { proofingOn } from '@/lib/galleries/gallerySettings';

import { visitorLabel } from './label';
import { retouchLabel } from './retouch';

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

// ── the photo drawer and notes (plan p07 M2, D7.14) ─────────────────────────────────────────────

/** A note as the studio sees it: `readAt` for a visitor note the studio has read. */
export type StudioNote = { id: string; author: 'visitor' | 'studio'; body: string; createdAt: string; readAt: string | null };

/** One visitor in a photo's drawer: their label, whether they hearted it, and their thread with the studio. */
/** A retouch the visitor asked for (D7.15): its kind and its label ("Other" for a kind no longer listed). */
export type DrawerRetouch = { kind: string; label: string };

export type DrawerVisitor = { id: string; label: string; email: string | null; hearted: boolean; retouch: DrawerRetouch[]; notes: StudioNote[] };

/**
 * The drawer of one photo (`GET …/photos/[photoId]/proofing`): every visitor who hearted it, wrote on it
 * or asked for a retouch of it, oldest first, each with their retouch kinds (T7.10) and their thread.
 */
export async function photoProofing(galleryId: string, photoId: string, opts?: Options): Promise<{ visitors: DrawerVisitor[] }> {
  await requireGallery(galleryId, opts);
  const [visitors, notes, retouch] = await Promise.all([
    listPhotoVisitors({ galleryId, photoId }, opts),
    listPhotoNotes({ galleryId, photoId }, opts),
    listPhotoRetouch({ galleryId, photoId }, opts),
  ]);
  const asked = new Map<string, DrawerRetouch[]>();
  for (const r of retouch) {
    const list = asked.get(r.visitor_id) ?? [];
    list.push({ kind: r.kind, label: retouchLabel(r.kind) });
    asked.set(r.visitor_id, list);
  }
  const byVisitor = new Map<string, StudioNote[]>();
  for (const n of notes) {
    const list = byVisitor.get(n.visitor_id) ?? [];
    list.push({ id: n.id, author: n.author, body: n.body, createdAt: n.created_at, readAt: n.read_at });
    byVisitor.set(n.visitor_id, list);
  }
  return {
    visitors: visitors.map((v) => ({
      id: v.id,
      label: visitorLabel({ name: v.name, email: v.email, guestNo: v.guest_no }),
      email: v.name ? v.email : null,
      hearted: v.hearted === 1,
      retouch: asked.get(v.id) ?? [],
      notes: byVisitor.get(v.id) ?? [],
    })),
  };
}

const CHANGED = 'changes() > 0';

/**
 * The studio answers in a visitor's thread (D7.14): the reply and its audit row (ids only, never the
 * text) in one batch. A photo or visitor not of this gallery → 404.
 */
export async function replyToVisitor(galleryId: string, input: { photoId: string; visitorId: string; body: string }, now: Date, opts?: Options): Promise<StudioNote> {
  await requireGallery(galleryId, opts);
  const id = crypto.randomUUID();
  const iso = now.toISOString();
  const [reply] = await batch(
    [
      insertStudioReplyStatement({ id, galleryId, photoId: input.photoId, visitorId: input.visitorId, body: input.body, now: iso }),
      conditionalAuditStatement(
        { action: 'create', entity: 'photo_comments', entityId: id, summary: 'Answered a note', details: { galleryId, photoId: input.photoId, visitorId: input.visitorId } },
        CHANGED,
        [],
      ),
    ],
    opts,
  );
  if ((reply?.changes ?? 0) === 0) throw new AppError('No such thread', 'NOT_FOUND', { status: 404, message: 'This photo or visitor is no longer in the gallery.' });
  return { id, author: 'studio', body: input.body, createdAt: iso, readAt: null };
}

/** The studio deletes a note (any author) with its audit row (ids only). Not of this gallery → 404. */
export async function deleteNote(galleryId: string, noteId: string, opts?: Options): Promise<void> {
  await requireGallery(galleryId, opts);
  const [deleted] = await batch(
    [
      deleteNoteStatement({ id: noteId, galleryId }),
      conditionalAuditStatement({ action: 'delete', entity: 'photo_comments', entityId: noteId, summary: 'Deleted a note', details: { galleryId } }, CHANGED, []),
    ],
    opts,
  );
  if ((deleted?.changes ?? 0) === 0) throw new AppError('No such note', 'NOT_FOUND', { status: 404, message: 'This note no longer exists.' });
}

/** Opening a photo's drawer marks its visitor notes read (D7.14). Returns how many were unread. */
export async function markPhotoNotesRead(galleryId: string, photoId: string, now: Date, opts?: Options): Promise<number> {
  await requireGallery(galleryId, opts);
  const [marked] = await batch([markPhotoNotesReadStatement({ galleryId, photoId, now: now.toISOString() })], opts);
  return marked?.changes ?? 0;
}
