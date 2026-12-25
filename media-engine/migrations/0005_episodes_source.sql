-- Remember that a work has no episode source, so the sync stops retrying it every run.
ALTER TABLE works ADD COLUMN episodes_source TEXT;   -- kitsu | none
CREATE INDEX IF NOT EXISTS ix_works_eps_source ON works(episodes_source);
