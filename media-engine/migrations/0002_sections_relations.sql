-- Phase 1.1: a work can sit in more than one section; related works are linked, never merged.
CREATE TABLE IF NOT EXISTS work_sections (
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  section TEXT NOT NULL,
  PRIMARY KEY (work_id, section)
);
CREATE INDEX IF NOT EXISTS ix_work_sections_section ON work_sections(section);

CREATE TABLE IF NOT EXISTS work_relations (
  work_id         TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  related_work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL DEFAULT 'related',  -- adaptation | edition | related
  note            TEXT,
  PRIMARY KEY (work_id, related_work_id, kind)
);

-- keep the section column in sync for reads that only look at works.section
INSERT OR IGNORE INTO work_sections (work_id, section) SELECT id, section FROM works;
