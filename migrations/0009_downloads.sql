-- Migration number: 0009 	 2026-12-01T19:59:54.802Z
-- Downloads (plan p09): the optional download PIN (sealed like the gallery password, D9.6; a change
-- bumps the version so old mk_ cookies stop), one event per download action (D9.7: a ZIP is one row
-- however many requests it takes) and the per-photo single-download counter. No cascades (D5.17): the
-- purges delete these rows first (lib/galleries/photoDependents.ts). No triggers. Forward-only once it
-- reaches the remote D1; safe for the running code (two defaulted columns, two new tables).

ALTER TABLE galleries ADD COLUMN download_pin_sealed TEXT;
ALTER TABLE galleries ADD COLUMN download_pin_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE download_events (
  id           TEXT NOT NULL,
  gallery_id   TEXT NOT NULL,
  visitor_id   TEXT NOT NULL,
  kind         TEXT NOT NULL,
  size         TEXT NOT NULL,
  set_id       TEXT,
  photo_count  INTEGER NOT NULL DEFAULT 0,
  bytes        INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  CONSTRAINT pk_download_events PRIMARY KEY (id),
  CONSTRAINT fk_download_events_visitor FOREIGN KEY (visitor_id, gallery_id) REFERENCES visitors (id, gallery_id),
  CONSTRAINT ck_download_events_kind CHECK (kind IN ('single', 'set', 'all', 'favourites')),
  CONSTRAINT ck_download_events_size CHECK (size IN ('web', 'full')),
  CONSTRAINT ck_download_events_counts CHECK (photo_count >= 0 AND bytes >= 0)
);
-- The Downloads tab (newest first, keyset), the gallery purge.
CREATE INDEX ix_download_events_gallery ON download_events (gallery_id, created_at);
-- A visitor's events (Phase 11), the purge before visitors.
CREATE INDEX ix_download_events_visitor ON download_events (visitor_id);

CREATE TABLE photo_downloads (
  photo_id     TEXT NOT NULL,
  gallery_id   TEXT NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0,
  last_at      TEXT NOT NULL,
  CONSTRAINT pk_photo_downloads PRIMARY KEY (photo_id),
  CONSTRAINT fk_photo_downloads_photo FOREIGN KEY (photo_id, gallery_id) REFERENCES photos (id, gallery_id),
  CONSTRAINT ck_photo_downloads_count CHECK (count >= 0)
);
-- The manager's badges and Phase 11's most downloaded, per gallery.
CREATE INDEX ix_photo_downloads_gallery ON photo_downloads (gallery_id, count);
