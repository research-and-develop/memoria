-- Migration number: 0007 	 2026-11-26T12:18:38.401Z
-- The studio's own gallery presets (plan p04 T4.9, D4.19). The built-in presets (Wedding, Portrait, …)
-- live in code (apps/web/src/lib/settings/presets.ts), never here: they improve without a migration,
-- and they cannot be renamed or deleted by construction. A preset holds choices only (`settings`, JSON,
-- parsed by the app; unknown fields ignored): never a password, a watermark image or a gallery's
-- identity. Forward-only once it reaches the remote D1.

CREATE TABLE presets (
  id         TEXT NOT NULL,
  name       TEXT NOT NULL,
  settings   TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT pk_presets PRIMARY KEY (id),
  CONSTRAINT ck_presets_name CHECK (length(name) BETWEEN 1 AND 60),
  CONSTRAINT ck_presets_settings CHECK (json_valid(settings) AND json_type(settings) = 'object')
);

-- Names are unique whatever their case ("Wedding (custom)" once).
CREATE UNIQUE INDEX uq_presets_name ON presets (name COLLATE NOCASE);
