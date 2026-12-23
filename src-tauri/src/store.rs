use std::collections::HashMap;

use chrono::{NaiveDate, NaiveDateTime};
use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::db::Db;
use crate::error::{Result, invalid};
use crate::models::*;

const PLATFORMS: &[&str] = &["youtube", "tiktok", "instagram", "facebook", "x"];
const FORMATS: &[&str] = &["short", "long"];
const STAGES: &[&str] = &["idea", "script", "recording", "editing", "ready", "posted"];

pub fn now() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn required<'a>(value: &'a str, label: &str) -> Result<&'a str> {
    let value = value.trim();
    if value.is_empty() {
        return invalid(format!("{label} can't be empty."));
    }
    if value.chars().count() > 300 {
        return invalid(format!("{label} is longer than 300 characters."));
    }
    Ok(value)
}

fn one_of(value: &str, allowed: &[&str], label: &str) -> Result<()> {
    if allowed.contains(&value) { Ok(()) } else { invalid(format!("Unknown {label}: {value}")) }
}

fn date(value: &Option<String>) -> Result<()> {
    match value {
        Some(day) if NaiveDate::parse_from_str(day, "%Y-%m-%d").is_err() => invalid("That date isn't valid."),
        _ => Ok(()),
    }
}

pub fn web_link(value: &str) -> Result<&str> {
    let value = value.trim();
    let web = value.starts_with("https://") || value.starts_with("http://");
    if value.is_empty() || (web && !value.contains(char::is_whitespace)) {
        Ok(value)
    } else {
        invalid("Links must start with https://")
    }
}

pub fn list<T>(conn: &Connection, sql: &str, map: impl FnMut(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>> {
    let mut statement = conn.prepare(sql)?;
    let rows = statement.query_map([], map)?.collect::<rusqlite::Result<Vec<T>>>()?;
    Ok(rows)
}

fn must_exist(changed: usize, what: &str) -> Result<()> {
    if changed == 0 { invalid(format!("That {what} no longer exists.")) } else { Ok(()) }
}

impl Db {
    pub fn load(&self) -> Result<Workspace> {
        let conn = self.conn()?;
        let mut scenes: HashMap<String, Vec<Scene>> = HashMap::new();
        let all = list(&conn, "SELECT script_id, id, spoken, visual, on_screen FROM scenes ORDER BY script_id, position", |r| {
            let scene = Scene { id: r.get(1)?, spoken: r.get(2)?, visual: r.get(3)?, on_screen: r.get(4)? };
            Ok((r.get::<_, String>(0)?, scene))
        })?;
        for (script, scene) in all {
            scenes.entry(script).or_default().push(scene);
        }
        Ok(Workspace {
            data_dir: self.data_dir().to_string_lossy().into_owned(),
            projects: list(&conn, "SELECT id, name, color, position, archived FROM projects ORDER BY position, name", |r| {
                Ok(Project { id: r.get(0)?, name: r.get(1)?, color: r.get(2)?, position: r.get(3)?, archived: r.get(4)? })
            })?,
            channels: list(
                &conn,
                "SELECT id, platform, name, login, language, url, position, archived FROM channels ORDER BY position, name",
                |r| {
                    Ok(Channel {
                        id: r.get(0)?,
                        platform: r.get(1)?,
                        name: r.get(2)?,
                        login: r.get(3)?,
                        language: r.get(4)?,
                        url: r.get(5)?,
                        position: r.get(6)?,
                        archived: r.get(7)?,
                    })
                },
            )?,
            videos: list(
                &conn,
                "SELECT id, title, project_id, format, stage, notes, folder, target_date, archived, position, created_at, updated_at
                 FROM videos ORDER BY position, created_at DESC",
                |r| {
                    Ok(Video {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        project_id: r.get(2)?,
                        format: r.get(3)?,
                        stage: r.get(4)?,
                        notes: r.get(5)?,
                        folder: r.get(6)?,
                        target_date: r.get(7)?,
                        archived: r.get(8)?,
                        position: r.get(9)?,
                        created_at: r.get(10)?,
                        updated_at: r.get(11)?,
                    })
                },
            )?,
            scripts: list(&conn, "SELECT id, video_id, language, updated_at, text FROM scripts ORDER BY rowid", |r| {
                let id: String = r.get(0)?;
                let scenes = scenes.remove(&id).unwrap_or_default();
                Ok(Script { id, video_id: r.get(1)?, language: r.get(2)?, updated_at: r.get(3)?, text: r.get(4)?, scenes })
            })?,
            todos: list(&conn, "SELECT id, title, video_id, due_date, done_at, created_at FROM todos ORDER BY created_at, rowid", |r| {
                Ok(Todo {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    video_id: r.get(2)?,
                    due_date: r.get(3)?,
                    done_at: r.get(4)?,
                    created_at: r.get(5)?,
                })
            })?,
            posts: list(
                &conn,
                "SELECT id, video_id, channel_id, status, publish_at, title, caption, url, created_at, external_id, missing
                 FROM posts ORDER BY publish_at IS NULL, publish_at, rowid",
                |r| {
                    Ok(Post {
                        id: r.get(0)?,
                        video_id: r.get(1)?,
                        channel_id: r.get(2)?,
                        status: r.get(3)?,
                        publish_at: r.get(4)?,
                        title: r.get(5)?,
                        caption: r.get(6)?,
                        url: r.get(7)?,
                        created_at: r.get(8)?,
                        external_id: r.get(9)?,
                        missing: r.get(10)?,
                    })
                },
            )?,
            post_numbers: list(
                &conn,
                "SELECT post_id, day, views, likes, comments, shares, saves, followers_gained, watch_hours, avg_watched, click_rate
                 FROM post_numbers ORDER BY post_id, day",
                |r| {
                    Ok(PostNumbers {
                        post_id: r.get(0)?,
                        day: r.get(1)?,
                        views: r.get(2)?,
                        likes: r.get(3)?,
                        comments: r.get(4)?,
                        shares: r.get(5)?,
                        saves: r.get(6)?,
                        followers_gained: r.get(7)?,
                        watch_hours: r.get(8)?,
                        avg_watched: r.get(9)?,
                        click_rate: r.get(10)?,
                    })
                },
            )?,
            channel_numbers: list(&conn, "SELECT channel_id, day, followers FROM channel_numbers ORDER BY channel_id, day", |r| {
                Ok(ChannelNumbers { channel_id: r.get(0)?, day: r.get(1)?, followers: r.get(2)? })
            })?,
            links: crate::sync::links(&conn)?,
        })
    }

    pub fn save_project(&self, p: &Project) -> Result<()> {
        let name = required(&p.name, "The project name")?;
        let hex = p.color.strip_prefix('#').unwrap_or("");
        if hex.len() != 6 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return invalid("Pick a colour for the project.");
        }
        self.conn()?.execute(
            "INSERT INTO projects (id, name, color, position, archived) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET name = ?2, color = ?3, position = ?4, archived = ?5",
            params![p.id, name, p.color, p.position, p.archived],
        )?;
        Ok(())
    }

    /// Videos keep existing without a project.
    pub fn delete_project(&self, id: &str) -> Result<()> {
        must_exist(self.conn()?.execute("DELETE FROM projects WHERE id = ?1", [id])?, "project")
    }

    pub fn save_channel(&self, c: &Channel) -> Result<()> {
        let name = required(&c.name, "The channel name")?;
        one_of(&c.platform, PLATFORMS, "platform")?;
        let url = web_link(&c.url)?;
        self.conn()?.execute(
            "INSERT INTO channels (id, platform, name, login, language, url, position, archived)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET platform = ?2, name = ?3, login = ?4, language = ?5, url = ?6, position = ?7, archived = ?8",
            params![c.id, c.platform, name, c.login.trim(), c.language, url, c.position, c.archived],
        )?;
        Ok(())
    }

    pub fn delete_channel(&self, id: &str) -> Result<()> {
        let conn = self.conn()?;
        let posts: i64 = conn.query_row("SELECT COUNT(*) FROM posts WHERE channel_id = ?1", [id], |r| r.get(0))?;
        if posts > 0 {
            return invalid("This channel has posts. Hide it instead, so their history stays.");
        }
        must_exist(conn.execute("DELETE FROM channels WHERE id = ?1", [id])?, "channel")
    }

    /// New videos go to the top of their column. A changed stage does too.
    pub fn save_video(&self, v: &Video) -> Result<()> {
        let title = required(&v.title, "The title")?;
        one_of(&v.format, FORMATS, "format")?;
        one_of(&v.stage, STAGES, "stage")?;
        date(&v.target_date)?;
        self.tx(|conn| {
            let current: Option<(String, i64)> = conn
                .query_row("SELECT stage, position FROM videos WHERE id = ?1", [&v.id], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()?;
            let position = match current {
                Some((stage, position)) if stage == v.stage => position,
                _ => top_of(conn, &v.stage)?,
            };
            conn.execute(
                "INSERT INTO videos (id, title, project_id, format, stage, notes, folder, target_date, archived, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)
                 ON CONFLICT(id) DO UPDATE SET title = ?2, project_id = ?3, format = ?4, stage = ?5, notes = ?6,
                   folder = ?7, target_date = ?8, archived = ?9, position = ?10, updated_at = ?11",
                params![
                    v.id, title, v.project_id, v.format, v.stage, v.notes, v.folder, v.target_date, v.archived, position, now()
                ],
            )?;
            Ok(())
        })
    }

    /// Puts a video in front of `before`, or at the end of the column without one.
    pub fn move_video(&self, id: &str, stage: &str, before: Option<&str>) -> Result<()> {
        one_of(stage, STAGES, "stage")?;
        self.tx(|conn| {
            let mut statement = conn.prepare("SELECT id FROM videos WHERE stage = ?1 AND id <> ?2 ORDER BY position, created_at DESC")?;
            let mut order = statement.query_map([stage, id], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?;
            let index = before.and_then(|b| order.iter().position(|o| o == b)).unwrap_or(order.len());
            order.insert(index, id.to_string());
            must_exist(
                conn.execute("UPDATE videos SET stage = ?2, updated_at = ?3 WHERE id = ?1", params![id, stage, now()])?,
                "video",
            )?;
            for (position, id) in order.iter().enumerate() {
                conn.execute("UPDATE videos SET position = ?2 WHERE id = ?1", params![id, position as i64])?;
            }
            Ok(())
        })
    }

    pub fn delete_video(&self, id: &str) -> Result<()> {
        must_exist(self.conn()?.execute("DELETE FROM videos WHERE id = ?1", [id])?, "video")
    }

    /// Replaces the whole script, scenes included.
    pub fn save_script(&self, s: &Script) -> Result<()> {
        let language = required(&s.language, "The script language")?;
        self.tx(|conn| {
            let taken: bool = conn.query_row(
                "SELECT EXISTS (SELECT 1 FROM scripts WHERE video_id = ?1 AND language = ?2 AND id <> ?3)",
                params![s.video_id, language, s.id],
                |r| r.get(0),
            )?;
            if taken {
                return invalid("This video already has a script in that language.");
            }
            let now = now();
            conn.execute(
                "INSERT INTO scripts (id, video_id, language, updated_at, text) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET language = ?3, updated_at = ?4, text = ?5",
                params![s.id, s.video_id, language, now, s.text],
            )?;
            conn.execute("DELETE FROM scenes WHERE script_id = ?1", [&s.id])?;
            for (position, scene) in s.scenes.iter().enumerate() {
                conn.execute(
                    "INSERT INTO scenes (id, script_id, position, spoken, visual, on_screen) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![scene.id, s.id, position as i64, scene.spoken, scene.visual, scene.on_screen],
                )?;
            }
            conn.execute("UPDATE videos SET updated_at = ?2 WHERE id = ?1", params![s.video_id, now])?;
            Ok(())
        })
    }

    pub fn delete_script(&self, id: &str) -> Result<()> {
        must_exist(self.conn()?.execute("DELETE FROM scripts WHERE id = ?1", [id])?, "script")
    }

    pub fn save_todo(&self, t: &Todo) -> Result<()> {
        let title = required(&t.title, "The to-do")?;
        date(&t.due_date)?;
        self.conn()?.execute(
            "INSERT INTO todos (id, title, video_id, due_date, done_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET title = ?2, video_id = ?3, due_date = ?4, done_at = ?5",
            params![t.id, title, t.video_id, t.due_date, t.done_at, now()],
        )?;
        Ok(())
    }

    pub fn delete_todo(&self, id: &str) -> Result<()> {
        must_exist(self.conn()?.execute("DELETE FROM todos WHERE id = ?1", [id])?, "to-do")
    }

    /// Once every post of a video is live, the video itself moves to Posted.
    pub fn save_post(&self, p: &Post) -> Result<()> {
        one_of(&p.status, &["planned", "posted"], "post status")?;
        let url = web_link(&p.url)?;
        match &p.publish_at {
            Some(at) if NaiveDateTime::parse_from_str(at, "%Y-%m-%dT%H:%M").is_err() => {
                return invalid("That date and time isn't valid.");
            }
            None if p.status == "posted" => return invalid("Add the date it was posted."),
            _ => {}
        }
        self.tx(|conn| {
            conn.execute(
                "INSERT INTO posts (id, video_id, channel_id, status, publish_at, title, caption, url, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(id) DO UPDATE SET channel_id = ?3, status = ?4, publish_at = ?5, title = ?6, caption = ?7, url = ?8,
                   external_id = CASE WHEN channel_id = ?3 THEN external_id ELSE '' END",
                params![p.id, p.video_id, p.channel_id, p.status, p.publish_at, p.title.trim(), p.caption, url, now()],
            )?;
            if p.status == "posted" { settle_stage(conn, &p.video_id) } else { Ok(()) }
        })
    }

    pub fn delete_post(&self, id: &str) -> Result<()> {
        must_exist(self.conn()?.execute("DELETE FROM posts WHERE id = ?1", [id])?, "post")
    }

    /// Writes one day of numbers in a single step. A row for the same day is replaced.
    pub fn save_numbers(&self, posts: &[PostNumbers], channels: &[ChannelNumbers]) -> Result<()> {
        for n in posts {
            date(&Some(n.day.clone()))?;
            let counts = [n.views, n.likes, n.comments, n.shares, n.saves];
            if counts.iter().flatten().any(|v| *v < 0) || n.watch_hours.is_some_and(|v| v < 0.0) {
                return invalid("Numbers can't be negative.");
            }
            if n.click_rate.is_some_and(|v| !(0.0..=100.0).contains(&v)) {
                return invalid("Click rate must be between 0 and 100%.");
            }
            // Viewers who rewatch a Short can push this above 100%.
            if n.avg_watched.is_some_and(|v| !(0.0..=1000.0).contains(&v)) {
                return invalid("Average watched must be between 0 and 1000%.");
            }
        }
        for n in channels {
            date(&Some(n.day.clone()))?;
            if n.followers < 0 {
                return invalid("Numbers can't be negative.");
            }
        }
        self.tx(|conn| {
            for n in posts {
                conn.execute(
                    "INSERT OR REPLACE INTO post_numbers
                       (post_id, day, views, likes, comments, shares, saves, followers_gained, watch_hours, avg_watched, click_rate)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        n.post_id, n.day, n.views, n.likes, n.comments, n.shares, n.saves, n.followers_gained, n.watch_hours,
                        n.avg_watched, n.click_rate
                    ],
                )?;
            }
            for n in channels {
                conn.execute(
                    "INSERT OR REPLACE INTO channel_numbers (channel_id, day, followers) VALUES (?1, ?2, ?3)",
                    params![n.channel_id, n.day, n.followers],
                )?;
            }
            Ok(())
        })
    }

    pub fn delete_post_numbers(&self, post_id: &str, day: &str) -> Result<()> {
        let changed = self.conn()?.execute("DELETE FROM post_numbers WHERE post_id = ?1 AND day = ?2", [post_id, day])?;
        must_exist(changed, "entry")
    }
}

/// Moves a video to Posted once none of its posts is still planned.
pub fn settle_stage(conn: &Connection, video_id: &str) -> Result<()> {
    conn.execute(
        "UPDATE videos SET stage = 'posted', position = ?2, updated_at = ?3 WHERE id = ?1 AND stage <> 'posted'
           AND NOT EXISTS (SELECT 1 FROM posts WHERE video_id = ?1 AND status = 'planned')",
        params![video_id, top_of(conn, "posted")?, now()],
    )?;
    Ok(())
}

pub fn top_of(conn: &Connection, stage: &str) -> Result<i64> {
    Ok(conn.query_row("SELECT COALESCE(MIN(position), 1) - 1 FROM videos WHERE stage = ?1", [stage], |r| r.get(0))?)
}
