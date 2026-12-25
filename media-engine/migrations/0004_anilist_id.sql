-- AniList id lives on the work for cheap sync queries; the external-ids table stays the source of truth.
ALTER TABLE works ADD COLUMN anilist_id INTEGER;
UPDATE works SET anilist_id = (SELECT CAST(e.external_work_id AS INTEGER) FROM work_external_ids e WHERE e.work_id = works.id AND e.source_id = 'anilist' LIMIT 1)
WHERE EXISTS (SELECT 1 FROM work_external_ids e WHERE e.work_id = works.id AND e.source_id = 'anilist');
CREATE INDEX IF NOT EXISTS ix_works_anilist ON works(anilist_id);
