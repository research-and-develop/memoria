/** Must match `ck_photo_comments_author` (migration 0008). */
export const COMMENT_AUTHORS = ['visitor', 'studio'] as const;
export type CommentAuthor = (typeof COMMENT_AUTHORS)[number];

/**
 * Mirrors `photo_comments` (plan p07 D7.14): a thread is (photo, visitor): the visitor's notes and the
 * studio's replies. Plain text, rendered as text. `read_at`: the studio read a visitor's note.
 */
export type PhotoCommentRow = {
  id: string;
  gallery_id: string;
  photo_id: string;
  visitor_id: string;
  author: CommentAuthor;
  body: string;
  read_at: string | null;
  created_at: string;
};

/** A thread returned to a visitor holds at most this many (the most recent, D7.14). */
export const THREAD_LIMIT = 100;
/** The studio's drawer reads at most this many notes of one photo. */
export const PHOTO_NOTES_LIMIT = 500;
/** Notes one visitor may leave in one gallery (D7.10). */
export const NOTES_PER_VISITOR = 200;
/** A note is 1–1000 characters (= `ck_photo_comments_body`). */
export const NOTE_MAX = 1000;
/** The digest counts at most this many notes ("more than 1000"). */
export const NOTES_PER_DIGEST_CAP = 1000;
