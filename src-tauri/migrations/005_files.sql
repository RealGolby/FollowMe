-- Folders with finished videos, and which video each file belongs to.
CREATE TABLE folders (path TEXT PRIMARY KEY COLLATE NOCASE);
CREATE TABLE files (
  path TEXT PRIMARY KEY COLLATE NOCASE,
  video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  -- Recognise a file that was renamed or moved outside the app.
  size INTEGER NOT NULL,
  modified TEXT NOT NULL
);
CREATE INDEX files_video ON files(video_id);
