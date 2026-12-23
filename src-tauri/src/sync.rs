//! Merges what a platform says into the workspace. Scripts, notes and to-dos are never touched.
use std::collections::{HashMap, HashSet};

use chrono::NaiveDate;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::db::Db;
use crate::error::{AppError, Result, invalid};
use crate::models::Link;
use crate::platform::{Account, Fetched, State, Upload, before_hashtag};
use crate::store::{list, now, settle_stage, top_of};

/// The same video usually goes up everywhere within days. Later, only a title that nothing else has is proof enough.
const SAME_VIDEO_DAYS: i64 = 30;

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    /// Uploads that were on the platform but not in FollowMe.
    pub added: usize,
    /// Posts that were already here and now follow their upload.
    pub linked: usize,
    pub warning: Option<String>,
}

/// What a sync has to know before it asks the platform.
pub struct Linked {
    pub platform: String,
    pub account_id: String,
    /// The uploads that already have a post here.
    pub known: Vec<String>,
    pub first: bool,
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

/// A short video here that the platform being synced has no post of yet.
struct Elsewhere {
    id: String,
    title: String,
    /// Captions on platforms without titles, where the first words are the title.
    captions: Vec<String>,
    /// When it went up, or when it was written down here if it hasn't yet.
    day: String,
    posted: bool,
}

type Counts = [Option<f64>; 8];

/// Hashtags, emoji and punctuation often differ, so "Castle! #shorts" is still the post planned as "castle".
fn plain(text: &str) -> String {
    let words = text.split_whitespace().filter(|w| !w.starts_with('#')).map(before_hashtag);
    let words = words.map(|w| w.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase());
    words.filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

fn is_distinct(plain_title: &str) -> bool {
    plain_title.split(' ').count() > 2
}

/// Whether a caption starts with this title. One or two words have to be all of it, or "Part 1" would fit anything.
fn opens(caption: &str, title: &str) -> bool {
    let rest = if title.is_empty() { None } else { caption.strip_prefix(title) };
    rest.is_some_and(|rest| rest.is_empty() || (rest.starts_with(' ') && is_distinct(title)))
}

fn is_named(upload: &Upload, title: &str) -> bool {
    let title = plain(title);
    !title.is_empty() && (title == plain(&upload.title) || (!upload.titled && opens(&plain(&upload.description), &title)))
}

impl Known {
    /// Whether only its text can tell which upload it is. The links from TikTok's share button don't say.
    fn unnamed(&self) -> bool {
        let short = ["vm.tiktok.com/", "vt.tiktok.com/", "tiktok.com/t/"].iter().any(|start| self.url.contains(start));
        self.external_id.is_empty() && (self.url.is_empty() || short)
    }
}

fn is_same(post: &Known, upload: &Upload) -> bool {
    if !post.unnamed() {
        return post.external_id == upload.id || (post.external_id.is_empty() && upload.is_at(&post.url));
    }
    // An older video with the same name can't be the one that is still planned.
    let possible = match &upload.state {
        State::Live { at, .. } => !post.planned || at.as_str() >= &post.created_at[..post.created_at.len().min(10)],
        _ => true,
    };
    let caption = plain(&post.caption);
    let title = if post.title.is_empty() { &post.video_title } else { &post.title };
    possible && (is_named(upload, title) || (!upload.titled && !caption.is_empty() && caption == plain(&upload.description)))
}

fn days_between(a: &str, b: &str) -> Option<i64> {
    let day = |at: &str| NaiveDate::parse_from_str(at.get(..10)?, "%Y-%m-%d").ok();
    Some((day(a)? - day(b)?).num_days())
}

/// The video this upload is another copy of. The closest one wins. `once` means no other upload has this title.
fn same_video(videos: &[Elsewhere], upload: &Upload, once: bool) -> Option<usize> {
    let State::Live { at, .. } = &upload.state else { return None };
    if !upload.short {
        return None;
    }
    let title = plain(&upload.title);
    let same = videos.iter().enumerate().filter(|(_, video)| {
        is_named(upload, &video.title) || video.captions.iter().any(|caption| opens(&plain(caption), &title))
    });
    let same: Vec<(i64, usize)> = same.filter_map(|(i, video)| Some((days_between(at, &video.day)?, i))).collect();
    let near = same.iter().filter(|(apart, i)| if videos[*i].posted { apart.abs() <= SAME_VIDEO_DAYS } else { *apart >= 0 });
    if let Some((_, i)) = near.min_by_key(|(apart, _)| apart.abs()) {
        return Some(*i);
    }
    match same[..] {
        [(_, i)] if once && videos[i].posted && is_distinct(&plain(&videos[i].title)) => Some(i),
        _ => None,
    }
}

impl Db {
    /// Fails before anything is saved when the account doesn't fit. True means it was connected before.
    pub fn check_account(&self, channel_id: &str, account: &Account) -> Result<bool> {
        let conn = self.conn()?;
        let other: Option<String> = conn
            .query_row(
                "SELECT c.name FROM links l JOIN channels c ON c.id = l.channel_id WHERE l.account_id = ?1 AND l.channel_id <> ?2",
                [&account.id, channel_id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(name) = other {
            return invalid(format!("You picked {}, which is already connected as {name}. Pick another one.", account.title));
        }
        let before: Option<(String, String)> = conn
            .query_row("SELECT account_id, title FROM links WHERE channel_id = ?1", [channel_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        match before {
            Some((id, title)) if id != account.id => {
                invalid(format!("You picked {}, but this one is connected to {title}. Pick {title} instead.", account.title))
            }
            before => Ok(before.is_some()),
        }
    }

    pub fn link_account(&self, channel_id: &str, account: &Account, project_id: Option<&str>) -> Result<()> {
        self.tx(|conn| {
            conn.execute(
                "INSERT INTO links (channel_id, account_id, title, project_id) VALUES (?1, ?2, ?3, ?4)",
                params![channel_id, account.id, account.title, project_id],
            )?;
            conn.execute("UPDATE channels SET url = ?2 WHERE id = ?1 AND url = ''", params![channel_id, account.page])?;
            Ok(())
        })
    }

    pub fn signed_in_again(&self, channel_id: &str) -> Result<()> {
        self.conn()?.execute("UPDATE links SET signed_out = 0, error = '' WHERE channel_id = ?1", [channel_id])?;
        Ok(())
    }

    pub fn set_link_project(&self, channel_id: &str, project_id: Option<&str>) -> Result<()> {
        self.conn()?.execute("UPDATE links SET project_id = ?2 WHERE channel_id = ?1", params![channel_id, project_id])?;
        Ok(())
    }

    /// Google asks apps to delete imported numbers on disconnect. Videos, scripts and posts stay.
    pub fn unlink_account(&self, channel_id: &str) -> Result<()> {
        self.tx(|conn| {
            for query in [
                "DELETE FROM post_numbers WHERE source <> 'manual' AND post_id IN (SELECT id FROM posts WHERE channel_id = ?1)",
                "DELETE FROM channel_numbers WHERE source <> 'manual' AND channel_id = ?1",
                "UPDATE posts SET external_id = '', missing = 0 WHERE channel_id = ?1",
                "DELETE FROM ignored WHERE channel_id = ?1",
                "DELETE FROM links WHERE channel_id = ?1",
            ] {
                conn.execute(query, [channel_id])?;
            }
            Ok(())
        })
    }

    pub fn linked(&self, channel_id: &str) -> Result<Linked> {
        let conn = self.conn()?;
        let link: Option<(String, String, bool)> = conn
            .query_row(
                "SELECT c.platform, l.account_id, l.synced_at IS NULL FROM links l JOIN channels c ON c.id = l.channel_id
                 WHERE l.channel_id = ?1",
                [channel_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let Some((platform, account_id, first)) = link else {
            return invalid("This channel isn't connected.");
        };
        let mut statement = conn.prepare("SELECT external_id FROM posts WHERE channel_id = ?1 AND external_id <> ''")?;
        let known = statement.query_map([channel_id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(Linked { platform, account_id, known, first })
    }

    pub fn sync_failed(&self, channel_id: &str, error: &AppError) -> Result<()> {
        self.conn()?.execute(
            "UPDATE links SET error = ?2, signed_out = ?3 WHERE channel_id = ?1",
            params![channel_id, error.to_string(), matches!(error, AppError::SignedOut(_))],
        )?;
        Ok(())
    }

    /// Everything from one sync is saved together or not at all.
    pub fn apply(&self, channel_id: &str, fetched: &Fetched) -> Result<SyncResult> {
        self.tx(|conn| {
            let link: Option<(Option<String>, String)> = conn
                .query_row(
                    "SELECT l.project_id, c.platform FROM links l JOIN channels c ON c.id = l.channel_id WHERE l.channel_id = ?1",
                    [channel_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            // Disconnected while the answers were still coming in.
            let Some((project, platform)) = link else {
                return invalid("This channel isn't connected.");
            };
            let mut result = SyncResult { warning: fetched.warning.clone(), ..Default::default() };
            let mut posts = known_posts(conn, channel_id)?;
            let mut elsewhere = videos_elsewhere(conn, &platform)?;
            let ignored: HashSet<String> = {
                let mut statement = conn.prepare("SELECT external_id FROM ignored WHERE channel_id = ?1")?;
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
                        !used.contains(i) && p.unnamed() == by_title && is_same(p, upload)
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
            let mut titles: HashMap<String, usize> = HashMap::new();
            for upload in &uploads {
                *titles.entry(plain(&upload.title)).or_default() += 1;
            }
            for upload in uploads {
                let index = match taken.get(upload.id.as_str()) {
                    Some(i) => *i,
                    None => {
                        let wanted = matches!(upload.state, State::Live { listed: true, .. } | State::Scheduled(_));
                        if !wanted || ignored.contains(&upload.id) {
                            continue;
                        }
                        let kind = fetched.kinds.get(&upload.id).copied();
                        posts.push(match same_video(&elsewhere, upload, titles[&plain(&upload.title)] == 1) {
                            Some(i) => join(conn, channel_id, &elsewhere.swap_remove(i), upload)?,
                            None => import(conn, channel_id, project.as_deref(), upload, kind)?,
                        });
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
                    save_counts(conn, &platform, &post.id, &today, upload, fetched)?;
                    save_past_views(conn, &platform, &post.id, upload, fetched)?;
                }
            }
            let there: HashSet<&str> = fetched.uploads.iter().map(|u| u.id.as_str()).collect();
            for post in posts.iter().filter(|p| !p.external_id.is_empty()) {
                let missing = !there.contains(post.external_id.as_str());
                conn.execute("UPDATE posts SET missing = ?2 WHERE id = ?1 AND missing <> ?2", params![post.id, missing])?;
            }
            save_followers(conn, &platform, channel_id, &today, fetched)?;
            conn.execute(
                "UPDATE links SET title = ?2, synced_at = ?3, error = ?4, signed_out = 0 WHERE channel_id = ?1",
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

fn videos_elsewhere(conn: &Connection, platform: &str) -> Result<Vec<Elsewhere>> {
    let mut statement = conn.prepare(
        "SELECT v.id, v.title, v.created_at, p.caption, c.platform = 'youtube', CASE p.status WHEN 'posted' THEN p.publish_at END
         FROM videos v LEFT JOIN posts p ON p.video_id = v.id LEFT JOIN channels c ON c.id = p.channel_id
         WHERE v.format = 'short' AND NOT EXISTS
           (SELECT 1 FROM posts o JOIN channels oc ON oc.id = o.channel_id WHERE o.video_id = v.id AND oc.platform = ?1)
         ORDER BY v.id, p.publish_at",
    )?;
    let mut rows = statement.query([platform])?;
    let mut videos: Vec<Elsewhere> = Vec::new();
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        if videos.last().is_none_or(|v| v.id != id) {
            videos.push(Elsewhere { id, title: row.get(1)?, captions: Vec::new(), day: row.get(2)?, posted: false });
        }
        let video = videos.last_mut().expect("a video was just added");
        if let (Some(caption), Some(false)) = (row.get(3)?, row.get(4)?) {
            video.captions.push(caption);
        }
        if let (false, Some(at)) = (video.posted, row.get(5)?) {
            (video.day, video.posted) = (at, true);
        }
    }
    Ok(videos)
}

/// Adds the upload as one more post of a video that is already here.
fn join(conn: &Connection, channel_id: &str, video: &Elsewhere, upload: &Upload) -> Result<Known> {
    let State::Live { at, .. } = &upload.state else { return invalid("Only live videos are matched with others.") };
    let post = Known {
        id: uuid::Uuid::new_v4().to_string(),
        video_id: video.id.clone(),
        external_id: upload.id.clone(),
        url: String::new(),
        title: String::new(),
        video_title: video.title.clone(),
        caption: String::new(),
        // As if it had been planned here, so the video moves to Posted when nothing else is left to do.
        planned: true,
        imported: false,
        kind: String::new(),
        created_at: now(),
    };
    conn.execute(
        "INSERT INTO posts (id, video_id, channel_id, status, publish_at, external_id, created_at) VALUES (?1, ?2, ?3, 'planned', ?4, ?5, ?6)",
        params![post.id, post.video_id, channel_id, at, upload.id, post.created_at],
    )?;
    Ok(post)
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
    let (title, caption) = if live && !upload.titled && !post.imported {
        // The start of a caption is no better than a title written here.
        (or(&post.title, &upload.title), upload.description.clone())
    } else if live {
        (or(&upload.title, &post.title), upload.description.clone())
    } else {
        (or(&post.title, &upload.title), or(&post.caption, &upload.description))
    };
    let url = if upload.is_at(&post.url) || upload.url.is_empty() { &post.url } else { &upload.url };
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
        // Follows a rename on the platform, unless the video got its own title here.
        conn.execute(
            "UPDATE videos SET title = ?2 WHERE id = ?1 AND title = ?3 AND title <> ?2",
            params![post.video_id, title, post.title],
        )?;
        // The length was only a guess until the platform counted the video as a Short or not.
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
fn save_counts(conn: &Connection, source: &str, post_id: &str, today: &str, upload: &Upload, fetched: &Fetched) -> Result<()> {
    let totals = fetched.totals.get(&upload.id).cloned().unwrap_or_default();
    let whole = |n: Option<i64>| n.map(|n| n.max(0) as f64);
    let new: Counts = [
        whole(upload.views),
        whole(upload.likes),
        whole(upload.comments),
        whole(totals.shares),
        whole(totals.saves),
        totals.followers_gained.map(|n| n as f64),
        totals.watch_hours,
        totals.avg_watched,
    ];
    let mut statement = conn.prepare_cached(
        "SELECT views, likes, comments, shares, saves, followers_gained, watch_hours, avg_watched
         FROM post_numbers WHERE post_id = ?1 ORDER BY day",
    )?;
    let mut last: Counts = [None; 8];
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
        "INSERT INTO post_numbers
           (post_id, day, views, likes, comments, shares, saves, followers_gained, watch_hours, avg_watched, source)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(post_id, day) DO UPDATE SET views = COALESCE(?3, views), likes = COALESCE(?4, likes),
           comments = COALESCE(?5, comments), shares = COALESCE(?6, shares), saves = COALESCE(?7, saves),
           followers_gained = COALESCE(?8, followers_gained), watch_hours = COALESCE(?9, watch_hours),
           avg_watched = COALESCE(?10, avg_watched)",
        params![post_id, today, int(0), int(1), int(2), int(3), int(4), int(5), new[6], new[7], source],
    )?;
    Ok(())
}

/// Gives "new views in 28 days" something to compare with from the first day on.
fn save_past_views(conn: &Connection, source: &str, post_id: &str, upload: &Upload, fetched: &Fetched) -> Result<()> {
    for (day, views) in &fetched.past_views {
        let Some(views) = views.get(&upload.id) else { continue };
        conn.execute(
            "INSERT OR IGNORE INTO post_numbers (post_id, day, views, source) VALUES (?1, ?2, ?3, ?4)",
            params![post_id, day, upload.views.map_or(*views, |now| now.min(*views)).max(0), source],
        )?;
    }
    Ok(())
}

/// Numbers typed in for a past day are kept.
fn save_followers(conn: &Connection, source: &str, channel_id: &str, today: &str, fetched: &Fetched) -> Result<()> {
    if let Some(count) = fetched.account.followers {
        conn.execute(
            "INSERT INTO channel_numbers (channel_id, day, followers, source) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(channel_id, day) DO UPDATE SET followers = ?3, source = ?4",
            params![channel_id, today, count, source],
        )?;
    }
    for (day, count) in &fetched.followers {
        conn.execute(
            "INSERT OR IGNORE INTO channel_numbers (channel_id, day, followers, source) VALUES (?1, ?2, ?3, ?4)",
            params![channel_id, day, count, source],
        )?;
    }
    Ok(())
}

pub fn links(conn: &Connection) -> Result<Vec<Link>> {
    list(conn, "SELECT channel_id, title, project_id, synced_at, error, signed_out FROM links", |r| {
        Ok(Link {
            channel_id: r.get(0)?,
            title: r.get(1)?,
            project_id: r.get(2)?,
            synced_at: r.get(3)?,
            error: r.get(4)?,
            signed_out: r.get(5)?,
        })
    })
}
