-- Phase 2: cover checks are throttled per work, and sync needs a few helper indexes.
ALTER TABLE works ADD COLUMN cover_checked_at TEXT;
CREATE INDEX IF NOT EXISTS ix_works_cover_checked ON works(cover_checked_at);
CREATE INDEX IF NOT EXISTS ix_episodes_season ON episodes(season_id, number);
CREATE INDEX IF NOT EXISTS ix_media_video_status ON media_sources_video(status, verified_at);
