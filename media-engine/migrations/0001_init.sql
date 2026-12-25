-- KIRA Media Engine — initial schema (Phase 1)
-- Identity rule: source_id + external_work_id first, then ISBN, then canonical URL.
-- A normalised title is never a key; it is only used to find candidates.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS works (
  id                TEXT PRIMARY KEY,              -- internal id, immutable
  section           TEXT NOT NULL,                 -- korean_manhwa | chinese_manhua | comics | books | light_novels | novels | web_novels | anime | movies | series
  kind              TEXT,                          -- manga | manhwa | manhua | book | novel | anime | movie | series
  title_ar          TEXT,
  title_en          TEXT,
  title_original    TEXT,
  description_ar    TEXT,
  cover_url         TEXT,
  cover_color       TEXT,
  year              INTEGER,
  status            TEXT,
  country           TEXT,
  language          TEXT,
  rating            REAL,
  rating_source     TEXT,
  rating_count      INTEGER,
  chapters_count    INTEGER DEFAULT 0,
  episodes_count    INTEGER DEFAULT 0,
  runtime_minutes   INTEGER,
  format            TEXT,
  studio            TEXT,
  genres_json       TEXT,
  authors_json      TEXT,
  source_url        TEXT,
  canonical_url     TEXT,
  isbn13            TEXT,
  availability      TEXT DEFAULT 'metadata-only',  -- playable | readable | metadata-only | unavailable
  read_source_json  TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_works_isbn   ON works(isbn13) WHERE isbn13 IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_works_canon  ON works(canonical_url) WHERE canonical_url IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_works_section      ON works(section, title_ar);
CREATE INDEX IF NOT EXISTS ix_works_updated      ON works(updated_at DESC);
CREATE INDEX IF NOT EXISTS ix_works_year         ON works(year);

-- Level 1 of identity: the source's own id for the work.
CREATE TABLE IF NOT EXISTS work_external_ids (
  work_id          TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  source_id        TEXT NOT NULL,
  external_work_id TEXT NOT NULL,
  url              TEXT,
  confidence       TEXT DEFAULT 'exact',
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (source_id, external_work_id)
);
CREATE INDEX IF NOT EXISTS ix_wex_work ON work_external_ids(work_id);

-- Candidate search only. Never a constraint.
CREATE TABLE IF NOT EXISTS work_title_keys (
  work_id  TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  key      TEXT NOT NULL,
  lang     TEXT,
  PRIMARY KEY (work_id, key, lang)
);
CREATE INDEX IF NOT EXISTS ix_wtk_key ON work_title_keys(key);

CREATE TABLE IF NOT EXISTS genres (
  id      TEXT PRIMARY KEY,
  name_ar TEXT,
  name_en TEXT
);
CREATE TABLE IF NOT EXISTS work_genres (
  work_id  TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  genre_id TEXT NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
  PRIMARY KEY (work_id, genre_id)
);

CREATE TABLE IF NOT EXISTS people (
  id   TEXT PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS work_people (
  work_id   TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  role      TEXT NOT NULL,        -- author | artist | director | cast
  PRIMARY KEY (work_id, person_id, role)
);

CREATE TABLE IF NOT EXISTS studios (
  id   TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS work_studios (
  work_id   TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  PRIMARY KEY (work_id, studio_id)
);

CREATE TABLE IF NOT EXISTS seasons (
  id             TEXT PRIMARY KEY,
  work_id        TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  number         INTEGER NOT NULL,
  title          TEXT,
  year           INTEGER,
  episodes_count INTEGER DEFAULT 0,
  UNIQUE (work_id, number)
);

CREATE TABLE IF NOT EXISTS episodes (
  id          TEXT PRIMARY KEY,
  work_id     TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  season_id   TEXT REFERENCES seasons(id) ON DELETE CASCADE,
  number      INTEGER NOT NULL,
  title       TEXT,
  description TEXT,
  air_date    TEXT,
  duration    INTEGER,
  thumb_url   TEXT,
  UNIQUE (work_id, season_id, number)
);
CREATE INDEX IF NOT EXISTS ix_episodes_work ON episodes(work_id, number);

CREATE TABLE IF NOT EXISTS chapters (
  id          TEXT PRIMARY KEY,
  work_id     TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  number      REAL NOT NULL,
  title       TEXT,
  page_count  INTEGER,
  source_id   TEXT,
  availability TEXT DEFAULT 'unknown',   -- ok | images-unavailable | numbers-only | unknown
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (work_id, number)
);
CREATE INDEX IF NOT EXISTS ix_chapters_work ON chapters(work_id, number);

CREATE TABLE IF NOT EXISTS pages (
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  idx        INTEGER NOT NULL,
  url        TEXT NOT NULL,
  width      INTEGER,
  height     INTEGER,
  PRIMARY KEY (chapter_id, idx)
);

CREATE TABLE IF NOT EXISTS subtitles (
  id         TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  lang       TEXT NOT NULL,
  label      TEXT,
  url        TEXT NOT NULL,
  format     TEXT DEFAULT 'vtt'
);

-- A media source is a place we may legally take metadata or an authorised video URL from.
CREATE TABLE IF NOT EXISTS media_sources (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL,          -- metadata | chapters | video | images
  name         TEXT NOT NULL,
  base_url     TEXT,
  enabled      INTEGER NOT NULL DEFAULT 1,
  health       TEXT DEFAULT 'unknown', -- ok | degraded | down | unknown
  last_ok_at   TEXT,
  last_check_at TEXT,
  rate_limit_ms INTEGER DEFAULT 1000,
  notes        TEXT
);

CREATE TABLE IF NOT EXISTS source_mappings (
  id               TEXT PRIMARY KEY,
  source_id        TEXT NOT NULL REFERENCES media_sources(id) ON DELETE CASCADE,
  work_id          TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  external_work_id TEXT NOT NULL,
  confidence       TEXT DEFAULT 'exact',
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (source_id, external_work_id)
);

-- Authorised external video. No stream is scraped; the URL is registered by an admin.
CREATE TABLE IF NOT EXISTS media_sources_video (
  id         TEXT PRIMARY KEY,
  work_id    TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  episode_id TEXT REFERENCES episodes(id) ON DELETE CASCADE,
  provider   TEXT,
  url        TEXT NOT NULL,
  type       TEXT DEFAULT 'mp4',       -- mp4 | hls
  quality    TEXT,
  licensed   INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT,
  status     TEXT DEFAULT 'unknown'    -- ok | broken | unknown
);

CREATE TABLE IF NOT EXISTS sync_jobs (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,           -- metadata | episodes | covers | availability
  status      TEXT NOT NULL DEFAULT 'queued', -- queued | running | paused | done | failed
  started_at  TEXT,
  finished_at TEXT,
  cursor      TEXT,
  processed   INTEGER DEFAULT 0,
  failed      INTEGER DEFAULT 0,
  error       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_sync_jobs_kind ON sync_jobs(kind, created_at DESC);

CREATE TABLE IF NOT EXISTS sync_logs (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id   TEXT,
  ts       TEXT NOT NULL DEFAULT (datetime('now')),
  level    TEXT NOT NULL DEFAULT 'info',  -- info | warn | error
  source_id TEXT,
  work_id  TEXT,
  message  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_sync_logs_ts ON sync_logs(ts DESC);

CREATE TABLE IF NOT EXISTS user_progress (
  visitor_id   TEXT NOT NULL,
  work_id      TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL DEFAULT 'read',   -- read | watch
  chapter_no   REAL,
  episode_no   INTEGER,
  position     REAL DEFAULT 0,
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (visitor_id, work_id)
);

CREATE TABLE IF NOT EXISTS favorites (
  visitor_id TEXT NOT NULL,
  work_id    TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (visitor_id, work_id)
);

CREATE TABLE IF NOT EXISTS admin_users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt          TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_login    TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  admin_id   TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
