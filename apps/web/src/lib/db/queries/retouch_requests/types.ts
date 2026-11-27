/** Mirrors `retouch_requests` (plan p07 D7.15): one row per (visitor, photo, kind); `done_at` is Phase 8's. */
export type RetouchRequestRow = {
  visitor_id: string;
  photo_id: string;
  kind: string;
  gallery_id: string;
  done_at: string | null;
  created_at: string;
};
