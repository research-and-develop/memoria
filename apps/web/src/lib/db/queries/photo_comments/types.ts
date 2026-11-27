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
