-- Migration number: 0010 	 2026-12-02T12:29:12.215Z
-- Photo revisions (plan p05 M5, D5.27–D5.29): replace with an edited version and reprocess. A photo's
-- PENDING revision is the new `rev` the browser is uploading (at most one per photo); a RETIRED one holds
-- the keys a swap made obsolete, deleted by `media.purge` an hour later (an abandoned pending one after
-- 24 hours). A replaced original gets its own key (`original_rev`, NULL = the key every upload before M5
-- has). No cascades (D5.18): the purges delete revision rows first (lib/galleries/photoDependents.ts).
-- No triggers. Safe for the running code (two nullable columns, one new table).

ALTER TABLE photos ADD COLUMN original_rev TEXT CONSTRAINT ck_photos_original_rev CHECK (original_rev IS NULL OR (length(original_rev) = 8 AND original_rev NOT GLOB '*[^a-z2-9]*'));
-- The last replace (the manager's *Edited* badge).
ALTER TABLE photos ADD COLUMN replaced_at TEXT;

CREATE TABLE photo_revisions (
  photo_id    TEXT NOT NULL,
  rev         TEXT NOT NULL,
  gallery_id  TEXT NOT NULL,
  state       TEXT NOT NULL,
  kind        TEXT NOT NULL,
  base_rev    TEXT,
  declared    TEXT,
  keys        TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  CONSTRAINT pk_photo_revisions PRIMARY KEY (photo_id, rev),
  CONSTRAINT fk_photo_revisions_photo FOREIGN KEY (photo_id, gallery_id) REFERENCES photos (id, gallery_id),
  CONSTRAINT ck_photo_revisions_rev CHECK (length(rev) = 8 AND rev NOT GLOB '*[^a-z2-9]*'),
  CONSTRAINT ck_photo_revisions_state CHECK (state IN ('pending', 'retired')),
  CONSTRAINT ck_photo_revisions_kind CHECK (kind IN ('replace', 'reprocess')),
  CONSTRAINT ck_photo_revisions_pending CHECK (state = 'retired' OR (base_rev IS NOT NULL AND declared IS NOT NULL)),
  CONSTRAINT ck_photo_revisions_json CHECK (json_valid(keys) AND (declared IS NULL OR (json_valid(declared) AND length(declared) <= 2048)))
);
-- At most one pending revision per photo; a retried registration re-mints the same keys.
CREATE UNIQUE INDEX uq_photo_revisions_pending ON photo_revisions (photo_id) WHERE state = 'pending';
-- media.purge: the abandoned pending (24 h) and retired (1 h) revisions, oldest first.
CREATE INDEX ix_photo_revisions_sweep ON photo_revisions (state, created_at);
-- gallery.purge and the gallery's pending list.
CREATE INDEX ix_photo_revisions_gallery ON photo_revisions (gallery_id);
