/** Must match `ck_favorite_lists_kind` (migration 0008). */
export const FAVORITE_LIST_KINDS = ['favourites', 'rejected', 'named'] as const;
export type FavoriteListKind = (typeof FAVORITE_LIST_KINDS)[number];

/**
 * Mirrors `favorite_lists` (plan p07): every visitor has one `favourites` list (the selection, locked
 * while `submitted_at` is set, D7.9) and one `rejected` list (approval mode, D7.18), created at
 * identify; `named` lists come in M3 (D7.17).
 */
export type FavoriteListRow = {
  id: string;
  gallery_id: string;
  visitor_id: string;
  kind: FavoriteListKind;
  name: string | null;
  submitted_at: string | null;
  last_submitted_at: string | null;
  reopened_at: string | null;
  submit_count: number;
  note: string | null;
  share_token: string | null;
  created_at: string;
  updated_at: string;
};

export const FAVORITE_LIST_COLUMNS =
  'id, gallery_id, visitor_id, kind, name, submitted_at, last_submitted_at, reopened_at, submit_count, note, share_token, created_at, updated_at';

/** A visitor's named lists at most (plan p07 D7.17, D7.10). Import-free: the client's list picker reads it. */
export const NAMED_LISTS_MAX = 10;
