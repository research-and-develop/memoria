-- Migration number: 0008 	 2026-11-27T12:56:45.906Z
-- Proofing (plan p07): the visitors of a gallery, their lists (the favourites = the selection, the
-- rejected list of approval mode, named lists), the photos in them, retouch requests and notes.
-- Every proofing row names its gallery and references the photo AND the gallery (composite FKs), so
-- no row can point at another gallery's photo. No cascades (D5.17): the purges delete these rows first
-- (lib/galleries/photoDependents.ts, D7.12). No triggers. Forward-only once it reaches the remote D1.

-- Lets the proofing tables reference a photo AND its gallery (like fk_photos_set).
CREATE UNIQUE INDEX uq_photos_id_gallery ON photos (id, gallery_id);

-- A visitor of one gallery, recognised by the signed mp_ cookie (D7.4). What is asked depends on the
-- gallery's settings.identify (D7.23): nothing, a name, an email, or either; so both may be NULL.
CREATE TABLE visitors (
  id          TEXT NOT NULL,
  gallery_id  TEXT NOT NULL,
  mv_id       TEXT,
  name        TEXT,
  email       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT pk_visitors PRIMARY KEY (id),
  CONSTRAINT uq_visitors_id_gallery UNIQUE (id, gallery_id),
  CONSTRAINT fk_visitors_gallery FOREIGN KEY (gallery_id) REFERENCES galleries (id),
  CONSTRAINT ck_visitors_name CHECK (name IS NULL OR length(name) BETWEEN 1 AND 60),
  CONSTRAINT ck_visitors_email CHECK (email IS NULL OR length(email) BETWEEN 3 AND 254),
  CONSTRAINT ck_visitors_mv CHECK (mv_id IS NULL OR length(mv_id) = 22)
);
-- The Proofing card (newest first), Guest N (position by created_at), the daily identify cap, the purge.
CREATE INDEX ix_visitors_gallery ON visitors (gallery_id, created_at);

CREATE TABLE favorite_lists (
  id                TEXT NOT NULL,
  gallery_id        TEXT NOT NULL,
  visitor_id        TEXT NOT NULL,
  kind              TEXT NOT NULL,
  name              TEXT,
  submitted_at      TEXT,
  last_submitted_at TEXT,
  reopened_at       TEXT,
  submit_count      INTEGER NOT NULL DEFAULT 0,
  note              TEXT,
  share_token       TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT pk_favorite_lists PRIMARY KEY (id),
  CONSTRAINT uq_favorite_lists_id_gallery UNIQUE (id, gallery_id),
  CONSTRAINT uq_favorite_lists_share UNIQUE (share_token),
  CONSTRAINT fk_favorite_lists_visitor FOREIGN KEY (visitor_id, gallery_id) REFERENCES visitors (id, gallery_id),
  CONSTRAINT ck_favorite_lists_kind CHECK (kind IN ('favourites', 'rejected', 'named')),
  CONSTRAINT ck_favorite_lists_name CHECK ((kind = 'named') = (name IS NOT NULL) AND (name IS NULL OR length(name) BETWEEN 1 AND 40)),
  CONSTRAINT ck_favorite_lists_submit CHECK ((submitted_at IS NULL OR kind = 'favourites') AND submit_count >= 0 AND (note IS NULL OR length(note) <= 1000)),
  CONSTRAINT ck_favorite_lists_share CHECK (share_token IS NULL OR (kind = 'named' AND length(share_token) = 22))
);
-- One favourites and one rejected list per visitor (created at identify, D7.3).
CREATE UNIQUE INDEX uq_favorite_lists_system ON favorite_lists (visitor_id, kind) WHERE kind IN ('favourites', 'rejected');
-- The Proofing card, the lock check per gallery and the gallery purge.
CREATE INDEX ix_favorite_lists_gallery ON favorite_lists (gallery_id, kind, submitted_at);

CREATE TABLE favorites (
  list_id     TEXT NOT NULL,
  photo_id    TEXT NOT NULL,
  gallery_id  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT pk_favorites PRIMARY KEY (list_id, photo_id),
  CONSTRAINT fk_favorites_list FOREIGN KEY (list_id, gallery_id) REFERENCES favorite_lists (id, gallery_id),
  CONSTRAINT fk_favorites_photo FOREIGN KEY (photo_id, gallery_id) REFERENCES photos (id, gallery_id)
);
-- The photo purge (D7.12), the lock condition (D7.11) and the manager's heart badges (D7.19).
CREATE INDEX ix_favorites_photo ON favorites (photo_id);

CREATE TABLE retouch_requests (
  visitor_id  TEXT NOT NULL,
  photo_id    TEXT NOT NULL,
  kind        TEXT NOT NULL,
  gallery_id  TEXT NOT NULL,
  done_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT pk_retouch_requests PRIMARY KEY (visitor_id, photo_id, kind),
  CONSTRAINT fk_retouch_requests_visitor FOREIGN KEY (visitor_id, gallery_id) REFERENCES visitors (id, gallery_id),
  CONSTRAINT fk_retouch_requests_photo FOREIGN KEY (photo_id, gallery_id) REFERENCES photos (id, gallery_id),
  CONSTRAINT ck_retouch_requests_kind CHECK (length(kind) BETWEEN 1 AND 24 AND kind NOT GLOB '*[^a-z-]*')
);
CREATE INDEX ix_retouch_requests_photo ON retouch_requests (photo_id);

CREATE TABLE photo_comments (
  id          TEXT NOT NULL,
  gallery_id  TEXT NOT NULL,
  photo_id    TEXT NOT NULL,
  visitor_id  TEXT NOT NULL,
  author      TEXT NOT NULL,
  body        TEXT NOT NULL,
  read_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT pk_photo_comments PRIMARY KEY (id),
  CONSTRAINT fk_photo_comments_visitor FOREIGN KEY (visitor_id, gallery_id) REFERENCES visitors (id, gallery_id),
  CONSTRAINT fk_photo_comments_photo FOREIGN KEY (photo_id, gallery_id) REFERENCES photos (id, gallery_id),
  CONSTRAINT ck_photo_comments_author CHECK (author IN ('visitor', 'studio')),
  CONSTRAINT ck_photo_comments_body CHECK (length(body) BETWEEN 1 AND 1000),
  CONSTRAINT ck_photo_comments_read CHECK (read_at IS NULL OR author = 'visitor')
);
-- A thread, in order; the photo purge.
CREATE INDEX ix_photo_comments_photo ON photo_comments (photo_id, visitor_id, created_at);
-- The page state's thread markers, the per-visitor cap, the hourly digest.
CREATE INDEX ix_photo_comments_gallery ON photo_comments (gallery_id, visitor_id, created_at);
-- Unread badges in the manager.
CREATE INDEX ix_photo_comments_unread ON photo_comments (gallery_id, photo_id) WHERE author = 'visitor' AND read_at IS NULL;
