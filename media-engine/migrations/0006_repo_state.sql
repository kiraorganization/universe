-- Read-only snapshot of the site's own chapter files, so the dashboard compares
-- against the importer's record instead of pulling from sources a second time.
CREATE TABLE IF NOT EXISTS repo_state (
  work_key     TEXT PRIMARY KEY,          -- key as it appears in chapters.json
  work_id      TEXT,                      -- our internal id when it maps
  ours_latest  REAL,
  ours_count   INTEGER,
  source_latest REAL,                     -- newest number the importer pulled
  source_name  TEXT,
  last_added_at TEXT,
  updated_at   TEXT
);
CREATE INDEX IF NOT EXISTS ix_repo_state_work ON repo_state(work_id);

CREATE TABLE IF NOT EXISTS repo_meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);
