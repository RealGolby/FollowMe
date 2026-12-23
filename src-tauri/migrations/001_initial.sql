CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  color TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0
);

-- `login` names the account you sign in with. One Google account can own several channels.
CREATE TABLE channels (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('youtube', 'tiktok', 'instagram', 'facebook', 'x')),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  login TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE videos (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  format TEXT NOT NULL CHECK (format IN ('short', 'long')),
  stage TEXT NOT NULL CHECK (stage IN ('idea', 'script', 'recording', 'editing', 'ready', 'posted')),
  notes TEXT NOT NULL DEFAULT '',
  folder TEXT NOT NULL DEFAULT '',
  target_date TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX videos_stage ON videos(stage, position);

-- One script per language, so a Czech and an English version can live side by side.
CREATE TABLE scripts (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  language TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (video_id, language)
);

CREATE TABLE scenes (
  id TEXT PRIMARY KEY,
  script_id TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  spoken TEXT NOT NULL DEFAULT '',
  visual TEXT NOT NULL DEFAULT '',
  on_screen TEXT NOT NULL DEFAULT ''
);
CREATE INDEX scenes_script ON scenes(script_id, position);

CREATE TABLE todos (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  video_id TEXT REFERENCES videos(id) ON DELETE CASCADE,
  due_date TEXT,
  done_at TEXT,
  created_at TEXT NOT NULL
);

-- `publish_at` is the plan while status is 'planned' and the real time once it is 'posted'.
CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('planned', 'posted')),
  publish_at TEXT,
  title TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  CHECK (status = 'planned' OR publish_at IS NOT NULL)
);
CREATE INDEX posts_video ON posts(video_id);
CREATE INDEX posts_channel ON posts(channel_id);

-- Running totals as each platform shows them, one row per post and day. NULL means not entered.
CREATE TABLE post_numbers (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  shares INTEGER,
  saves INTEGER,
  followers_gained INTEGER,
  watch_hours REAL,
  avg_watched REAL,
  click_rate REAL,
  source TEXT NOT NULL DEFAULT 'manual',
  PRIMARY KEY (post_id, day)
);

CREATE TABLE channel_numbers (
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  followers INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  PRIMARY KEY (channel_id, day)
);
