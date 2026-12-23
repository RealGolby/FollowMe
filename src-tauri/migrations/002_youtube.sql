-- The Google sign-in itself is in the Windows Credential Manager, never in this file or its backups.
CREATE TABLE youtube_links (
  channel_id TEXT PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
  youtube_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  -- Videos found on YouTube are added to this project.
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  synced_at TEXT,
  error TEXT NOT NULL DEFAULT '',
  signed_out INTEGER NOT NULL DEFAULT 0
);

-- `external_id` is the video on the platform. `imported` means the sync created this post and its video.
ALTER TABLE posts ADD COLUMN external_id TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN imported INTEGER NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN missing INTEGER NOT NULL DEFAULT 0;
-- What the platform counts it as: 'short', 'long', or '' until it says so.
ALTER TABLE posts ADD COLUMN kind TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX posts_external ON posts(channel_id, external_id) WHERE external_id <> '';

-- A post deleted here must not come back with the next sync.
CREATE TABLE youtube_ignored (
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  PRIMARY KEY (channel_id, external_id)
);
CREATE TRIGGER posts_deleted AFTER DELETE ON posts WHEN OLD.external_id <> ''
BEGIN
  INSERT OR IGNORE INTO youtube_ignored (channel_id, external_id) VALUES (OLD.channel_id, OLD.external_id);
END;
