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

/**
 * *Guest N* (D7.23): the position among this gallery's visitors with neither name nor email. Needs the
 * visitor aliased `v`. Here, import-free, because the edge's shared-list read (p07 D7.17) uses it too.
 */
export const GUEST_NO = `CASE WHEN v.name IS NULL AND v.email IS NULL THEN
  (SELECT count(*) FROM visitors w WHERE w.gallery_id = v.gallery_id AND w.name IS NULL AND w.email IS NULL
    AND (w.created_at < v.created_at OR (w.created_at = v.created_at AND w.id <= v.id)))
  END AS guest_no`;
