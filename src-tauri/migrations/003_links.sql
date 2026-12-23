-- Connections are no longer only for YouTube.
ALTER TABLE youtube_links RENAME TO links;
ALTER TABLE links RENAME COLUMN youtube_id TO account_id;
ALTER TABLE youtube_ignored RENAME TO ignored;
