-- Timestamps are Unix epoch milliseconds (UTC).
-- D1 enforces foreign keys by default; the pragma makes the dependency on
-- ON DELETE CASCADE explicit for any other SQLite runtime.
PRAGMA foreign_keys = ON;

CREATE TABLE links (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  slug        TEXT    NOT NULL UNIQUE,
  destination TEXT    NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  CHECK (slug = lower(slug)),
  CHECK (destination LIKE 'http://%' OR destination LIKE 'https://%')
);

-- One design per link. `options` is the JSON-encoded DesignOptions from the
-- shared contract. The logo is stored as raw bytes and must always be written
-- as a bound parameter: a SQL statement is limited to 100 KB, a row to 2 MB.
CREATE TABLE designs (
  link_id    INTEGER PRIMARY KEY REFERENCES links (id) ON DELETE CASCADE,
  options    TEXT    NOT NULL CHECK (json_valid(options)),
  logo       BLOB,
  logo_mime  TEXT,
  updated_at INTEGER NOT NULL,
  CHECK ((logo IS NULL) = (logo_mime IS NULL)),
  CHECK (logo IS NULL OR length(logo) <= 204800)
);

-- One row per scan. No IP address is stored.
CREATE TABLE scans (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id     INTEGER NOT NULL REFERENCES links (id) ON DELETE CASCADE,
  scanned_at  INTEGER NOT NULL,
  country     TEXT,
  device_type TEXT    NOT NULL,
  os          TEXT    NOT NULL,
  referrer    TEXT,
  is_bot      INTEGER NOT NULL DEFAULT 0 CHECK (is_bot IN (0, 1))
);

CREATE INDEX scans_link_time ON scans (link_id, scanned_at);
