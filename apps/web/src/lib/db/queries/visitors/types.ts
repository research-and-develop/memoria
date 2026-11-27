/**
 * Mirrors `visitors` (migration 0008, plan p07 D7.3, D7.23): one visitor of one gallery. `name` and
 * `email` are what the visitor typed (either may be NULL: what is asked is the gallery's
 * `settings.identify`). Never logged (AGENTS.md): logs carry ids.
 */
export type VisitorRow = {
  id: string;
  gallery_id: string;
  mv_id: string | null;
  name: string | null;
  email: string | null;
  created_at: string;
  updated_at: string;
};

/** A visitor as the studio lists it: `guest_no` numbers the visitors with neither name nor email (*Guest N*). */
export type VisitorListRow = VisitorRow & { guest_no: number | null };

export const VISITOR_COLUMNS = 'id, gallery_id, mv_id, name, email, created_at, updated_at';

/** The studio's Proofing card lists at most this many, newest first (D7.19). */
export const VISITOR_LIST_LIMIT = 200;
/** New visitors a gallery accepts per day (D7.3: then 429). */
export const VISITORS_PER_GALLERY_DAY = 500;

export type VisitorInsert = {
  id: string;
  galleryId: string;
  mvId: string | null;
  name: string | null;
  email: string | null;
  now: string;
};
