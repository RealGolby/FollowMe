//! Merges what YouTube says into the workspace. Scripts, notes and to-dos are never touched.
use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::db::Db;
use crate::error::{AppError, Result, invalid};
use crate::store::{list, now, settle_stage, top_of};
use crate::youtube::{Account, Fetched, State, Upload};

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    /// Videos that were on YouTube but not in FollowMe.
    pub added: usize,
    /// Posts that were already here and now follow their YouTube video.
    pub linked: usize,
    pub warning: Option<String>,
}

struct Known {
    id: String,
    video_id: String,
    external_id: String,
    url: String,
    title: String,
    video_title: String,
    caption: String,
    planned: bool,
    imported: bool,
    kind: String,
    created_at: String,
}

type Counts = [Option<f64>; 7];

/// Hashtags are often added on upload, so "Castle #shorts" is still the post planned as "castle".
fn plain(title: &str) -> String {
    let words = title.split_whitespace().filter(|w| !w.starts_with('#'));
    words.collect::<Vec<_>>().join(" ").to_lowercase()
}

fn is_same(post: &Known, upload: &Upload) -> bool {
    if !post.external_id.is_empty() || !post.url.is_empty() {
        return post.external_id == upload.id || (post.external_id.is_empty() && post.url.contains(&upload.id));
    }
    let title = if post.title.is_empty() { &post.video_title } else { &post.title };
    // An older video with the same name can't be the one that is still planned.
    let possible = match &upload.state {
        State::Live { at, .. } => !post.planned || at.as_str() >= &post.created_at[..post.created_at.len().min(10)],
        _ => true,
    };
    possible && !plain(title).is_empty() && plain(title) == plain(&upload.title)
}

impl Db {
    /// Fails before anything is saved when the account doesn't fit. True means it was connected before.
    pub fn check_youtube(&self, channel_id: &str, account: &Account) -> Result<bool> {
        let conn = self.conn()?;
        let other: Option<String> = conn
            .query_row(
                "SELECT c.name FROM youtube_links l JOIN channels c ON c.id = l.channel_id
                 WHERE l.youtube_id = ?1 AND l.channel_id <> ?2",
                [&account.youtube_id, channel_id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(name) = other {
            return invalid(format!("You picked {}, which is already connected as {name}. Pick another channel.", account.title));
        }
        let before: Option<(String, String)> = conn
            .query_row("SELECT youtube_id, title FROM youtube_links WHERE channel_id = ?1", [channel_id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        match before {
            Some((id, title)) if id != account.youtube_id => {
                invalid(format!("You picked {}, but this one is connected to {title}. Pick {title} on Google's page.", account.title))
            }
            before => Ok(before.is_some()),
        }
    }

    pub fn link_youtube(&self, channel_id: &str, account: &Account, project_id: Option<&str>) -> Result<()> {
        let page = if account.handle.starts_with('@') {
            format!("https://www.youtube.com/{}", account.handle)
        } else {
            format!("https://www.youtube.com/channel/{}", account.youtube_id)
        };
        self.tx(|conn| {
            conn.execute(
                "INSERT INTO youtube_links (channel_id, youtube_id, title, project_id) VALUES (?1, ?2, ?3, ?4)",
                params![channel_id, account.youtube_id, account.title, project_id],
            )?;
            conn.execute("UPDATE channels SET url = ?2 WHERE id = ?1 AND url = ''", params![channel_id, page])?;
            Ok(())
        })
    }

    pub fn signed_in_again(&self, channel_id: &str) -> Result<()> {
        self.conn()?.execute("UPDATE youtube_links SET signed_out = 0, error = '' WHERE channel_id = ?1", [channel_id])?;
        Ok(())
    }

    pub fn set_youtube_project(&self, channel_id: &str, project_id: Option<&str>) -> Result<()> {
        let query = "UPDATE youtube_links SET project_id = ?2 WHERE channel_id = ?1";
        self.conn()?.execute(query, params![channel_id, project_id])?;
        Ok(())
    }

    /// Google asks apps to delete imported numbers on disconnect. Videos, scripts and posts stay.
    pub fn unlink_youtube(&self, channel_id: &str) -> Result<()> {
        self.tx(|conn| {
            for query in [
                "DELETE FROM post_numbers WHERE source = 'youtube' AND post_id IN (SELECT id FROM posts WHERE channel_id = ?1)",
                "DELETE FROM channel_numbers WHERE source = 'youtube' AND channel_id = ?1",
                "UPDATE posts SET external_id = '', missing = 0 WHERE channel_id = ?1",
                "DELETE FROM youtube_ignored WHERE channel_id = ?1",
                "DELETE FROM youtube_links WHERE channel_id = ?1",
            ] {
                conn.execute(query, [channel_id])?;
            }
            Ok(())
        })
    }

    /// The linked videos, and whether this is the first sync.
    pub fn youtube_known(&self, channel_id: &str) -> Result<(Vec<String>, bool)> {
        let conn = self.conn()?;
        let synced: Option<Option<String>> = conn
            .query_row("SELECT synced_at FROM youtube_links WHERE channel_id = ?1", [channel_id], |r| r.get(0))
            .optional()?;
        let Some(synced) = synced else {
            return invalid("This channel isn't connected to YouTube.");
        };
        let mut statement = conn.prepare("SELECT external_id FROM posts WHERE channel_id = ?1 AND external_id <> ''")?;
        let ids = statement.query_map([channel_id], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?;
        Ok((ids, synced.is_none()))
    }

    pub fn youtube_failed(&self, channel_id: &str, error: &AppError) -> Result<()> {
        self.conn()?.execute(
            "UPDATE youtube_links SET error = ?2, signed_out = ?3 WHERE channel_id = ?1",
            params![channel_id, error.to_string(), matches!(error, AppError::SignedOut)],
        )?;
        Ok(())
    }

    /// Everything from one sync is saved together or not at all.
    pub fn apply_youtube(&self, channel_id: &str, fetched: &Fetched) -> Result<SyncResult> {
        self.tx(|conn| {
            let project: Option<Option<String>> = conn
                .query_row("SELECT project_id FROM youtube_links WHERE channel_id = ?1", [channel_id], |r| r.get(0))
                .optional()?;
            // Disconnected while the answers were still coming in.
            let Some(project) = project else {
                return invalid("This channel isn't connected to YouTube.");
            };
            let mut result = SyncResult { warning: fetched.warning.clone(), ..Default::default() };
            let mut posts = known_posts(conn, channel_id)?;
            let ignored: HashSet<String> = {
                let mut statement = conn.prepare("SELECT external_id FROM youtube_ignored WHERE channel_id = ?1")?;
                statement.query_map([channel_id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?
            };
            // Oldest first, because every new video goes to the top of its column.
            let mut seen = HashSet::new();
            let mut uploads: Vec<&Upload> = fetched.uploads.iter().filter(|u| seen.insert(u.id.as_str())).collect();
            uploads.sort_by_key(|u| match &u.state {
                State::Live { at, .. } | State::Scheduled(at) => at.clone(),
                State::Hidden => String::new(),
            });
            // Links win over titles, or a second video with the same title could take the post.
            let mut taken: HashMap<&str, usize> = HashMap::new();
            let mut used = HashSet::new();
            for by_title in [false, true] {
                for upload in &uploads {
                    let fits = |(i, p): &(usize, &Known)| {
                        !used.contains(i) && (p.external_id.is_empty() && p.url.is_empty()) == by_title && is_same(p, upload)
                    };
                    if taken.contains_key(upload.id.as_str()) {
                        continue;
                    }
                    if let Some((i, _)) = posts.iter().enumerate().find(fits) {
                        taken.insert(&upload.id, i);
                        used.insert(i);
                    }
                }
            }
            let today = now()[..10].to_string();
            for upload in uploads {
                let index = match taken.get(upload.id.as_str()) {
                    Some(i) => *i,
                    None => {
                        let wanted = matches!(upload.state, State::Live { listed: true, .. } | State::Scheduled(_));
                        if !wanted || ignored.contains(&upload.id) {
                            continue;
                        }
                        let kind = fetched.kinds.get(&upload.id).copied();
                        posts.push(import(conn, channel_id, project.as_deref(), upload, kind)?);
                        result.added += 1;
                        posts.len() - 1
                    }
                };
                let post = &posts[index];
                if post.external_id.is_empty() {
                    result.linked += 1;
                }
                update(conn, post, upload, fetched.kinds.get(&upload.id).copied())?;
                if matches!(upload.state, State::Live { .. }) {
                    save_counts(conn, &post.id, &today, upload, fetched)?;
                    save_past_views(conn, &post.id, upload, fetched)?;
                }
            }
            let there: HashSet<&str> = fetched.uploads.iter().map(|u| u.id.as_str()).collect();
            for post in posts.iter().filter(|p| !p.external_id.is_empty()) {
                let missing = !there.contains(post.external_id.as_str());
                conn.execute("UPDATE posts SET missing = ?2 WHERE id = ?1 AND missing <> ?2", params![post.id, missing])?;
            }
            save_subscribers(conn, channel_id, &today, fetched)?;
            conn.execute(
                "UPDATE youtube_links SET title = ?2, synced_at = ?3, error = ?4, signed_out = 0 WHERE channel_id = ?1",
                params![channel_id, fetched.account.title, now(), fetched.warning.as_deref().unwrap_or("")],
            )?;
            Ok(result)
        })
    }
}

fn known_posts(conn: &Connection, channel_id: &str) -> Result<Vec<Known>> {
    let mut statement = conn.prepare(
        "SELECT p.id, p.video_id, p.external_id, p.url, p.title, v.title, p.caption, p.status = 'planned', p.imported, p.kind, p.created_at
         FROM posts p JOIN videos v ON v.id = p.video_id WHERE p.channel_id = ?1 ORDER BY p.status, p.publish_at, p.rowid",
    )?;
    let rows = statement.query_map([channel_id], |r| {
        Ok(Known {
            id: r.get(0)?,
            video_id: r.get(1)?,
            external_id: r.get(2)?,
            url: r.get(3)?,
            title: r.get(4)?,
            video_title: r.get(5)?,
            caption: r.get(6)?,
            planned: r.get(7)?,
            imported: r.get(8)?,
            kind: r.get(9)?,
            created_at: r.get(10)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn import(conn: &Connection, channel_id: &str, project: Option<&str>, upload: &Upload, kind: Option<&str>) -> Result<Known> {
    let (stage, at, day) = match &upload.state {
        State::Scheduled(at) => ("ready", at, Some(&at[..10])),
        State::Live { at, .. } => ("posted", at, None),
        State::Hidden => return invalid("Hidden videos are not imported."),
    };
    let id = || uuid::Uuid::new_v4().to_string();
    let title = if upload.title.trim().is_empty() { "Untitled" } else { upload.title.trim() };
    let post = Known {
        id: id(),
        video_id: id(),
        external_id: upload.id.clone(),
        url: String::new(),
        title: title.into(),
        video_title: title.into(),
        caption: String::new(),
        planned: stage == "ready",
        imported: true,
        kind: String::new(),
        created_at: now(),
    };
    let format = kind.unwrap_or(if upload.short { "short" } else { "long" });
    conn.execute(
        "INSERT INTO videos (id, title, project_id, format, stage, target_date, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![post.video_id, title, project, format, stage, day, top_of(conn, stage)?, at, now()],
    )?;
    conn.execute(
        "INSERT INTO posts (id, video_id, channel_id, status, publish_at, title, external_id, imported, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8)",
        params![
            post.id, post.video_id, channel_id, if post.planned { "planned" } else { "posted" }, at, title, upload.id, post.created_at
        ],
    )?;
    Ok(post)
}

/// A live video is mirrored. Until then the text written in FollowMe stays as it is.
fn update(conn: &Connection, post: &Known, upload: &Upload, kind: Option<&str>) -> Result<()> {
    let or = |mine: &str, theirs: &str| if mine.trim().is_empty() { theirs.to_string() } else { mine.to_string() };
    let live = matches!(upload.state, State::Live { .. });
    let (title, caption) = if live {
        (or(&upload.title, &post.title), upload.description.clone())
    } else {
        (or(&post.title, &upload.title), or(&post.caption, &upload.description))
    };
    let url = if post.url.contains(&upload.id) { post.url.clone() } else { format!("https://youtu.be/{}", upload.id) };
    let (status, at) = match &upload.state {
        State::Live { at, .. } => (Some("posted"), Some(at)),
        State::Scheduled(at) => (Some("planned"), Some(at)),
        State::Hidden => (None, None),
    };
    conn.execute(
        "UPDATE posts SET external_id = ?2, url = ?3, title = ?4, caption = ?5, status = COALESCE(?6, status),
           publish_at = COALESCE(?7, publish_at), kind = COALESCE(?8, kind) WHERE id = ?1",
        params![post.id, upload.id, url, title, caption, status, at, kind],
    )?;
    if post.imported {
        // Follows a rename on YouTube, unless the video got its own title here.
        conn.execute(
            "UPDATE videos SET title = ?2 WHERE id = ?1 AND title = ?3 AND title <> ?2",
            params![post.video_id, title, post.title],
        )?;
        // The length was only a guess until YouTube counted the video as a Short or not.
        if let (true, Some(kind)) = (post.kind.is_empty(), kind) {
            conn.execute("UPDATE videos SET format = ?2 WHERE id = ?1", params![post.video_id, kind])?;
        }
    }
    if live && post.planned {
        settle_stage(conn, &post.video_id)?;
    }
    Ok(())
}

/// Adds a row only when something changed, so hundreds of old videos don't grow the file every day.
fn save_counts(conn: &Connection, post_id: &str, today: &str, upload: &Upload, fetched: &Fetched) -> Result<()> {
    let totals = fetched.totals.get(&upload.id).cloned().unwrap_or_default();
    let whole = |n: Option<i64>| n.map(|n| n.max(0) as f64);
    let new: Counts = [
        whole(upload.views),
        whole(upload.likes),
        whole(upload.comments),
        whole(totals.shares),
        totals.followers_gained.map(|n| n as f64),
        totals.watch_hours,
        totals.avg_watched,
    ];
    let mut statement = conn.prepare_cached(
        "SELECT views, likes, comments, shares, followers_gained, watch_hours, avg_watched
         FROM post_numbers WHERE post_id = ?1 ORDER BY day",
    )?;
    let mut last: Counts = [None; 7];
    let mut rows = statement.query([post_id])?;
    while let Some(row) = rows.next()? {
        for (i, value) in last.iter_mut().enumerate() {
            *value = row.get::<_, Option<f64>>(i)?.or(*value);
        }
    }
    if new.iter().zip(&last).all(|(new, last)| new.is_none() || new == last) {
        return Ok(());
    }
    let int = |i: usize| new[i].map(|n| n as i64);
    conn.execute(
        "INSERT INTO post_numbers (post_id, day, views, likes, comments, shares, followers_gained, watch_hours, avg_watched, source)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'youtube')
         ON CONFLICT(post_id, day) DO UPDATE SET views = COALESCE(?3, views), likes = COALESCE(?4, likes),
           comments = COALESCE(?5, comments), shares = COALESCE(?6, shares), followers_gained = COALESCE(?7, followers_gained),
           watch_hours = COALESCE(?8, watch_hours), avg_watched = COALESCE(?9, avg_watched)",
        params![post_id, today, int(0), int(1), int(2), int(3), int(4), new[5], new[6]],
    )?;
    Ok(())
}

/// Gives "new views in 28 days" something to compare with from the first day on.
fn save_past_views(conn: &Connection, post_id: &str, upload: &Upload, fetched: &Fetched) -> Result<()> {
    for (day, views) in &fetched.past_views {
        let Some(views) = views.get(&upload.id) else { continue };
        conn.execute(
            "INSERT OR IGNORE INTO post_numbers (post_id, day, views, source) VALUES (?1, ?2, ?3, 'youtube')",
            params![post_id, day, upload.views.map_or(*views, |now| now.min(*views)).max(0)],
        )?;
    }
    Ok(())
}

/// Today's count is exact as far as YouTube tells it. Earlier days are worked out backwards from it.
fn save_subscribers(conn: &Connection, channel_id: &str, today: &str, fetched: &Fetched) -> Result<()> {
    let Some(mut count) = fetched.account.subscribers else { return Ok(()) };
    conn.execute(
        "INSERT INTO channel_numbers (channel_id, day, followers, source) VALUES (?1, ?2, ?3, 'youtube')
         ON CONFLICT(channel_id, day) DO UPDATE SET followers = ?3, source = 'youtube'",
        params![channel_id, today, count],
    )?;
    for (day, change) in fetched.days.iter().rev() {
        conn.execute(
            "INSERT OR IGNORE INTO channel_numbers (channel_id, day, followers, source) VALUES (?1, ?2, ?3, 'youtube')",
            params![channel_id, day, count.max(0)],
        )?;
        count -= change;
    }
    Ok(())
}

pub fn links(conn: &Connection) -> Result<Vec<crate::models::YoutubeLink>> {
    list(conn, "SELECT channel_id, title, project_id, synced_at, error, signed_out FROM youtube_links", |r| {
        Ok(crate::models::YoutubeLink {
            channel_id: r.get(0)?,
            title: r.get(1)?,
            project_id: r.get(2)?,
            synced_at: r.get(3)?,
            error: r.get(4)?,
            signed_out: r.get(5)?,
        })
    })
}
