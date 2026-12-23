//! Reads one channel: its uploads and counts, plus the reports only the owner can see.
use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Days, Local, NaiveDate};
use serde::Serialize;
use serde_json::Value;

use crate::error::{AppError, Result, invalid};
use crate::google::Google;

/// The longest a report on single videos may be.
const REPORT_ROWS: usize = 200;
/// The periods on the Numbers page. The first sync fetches where the views stood before each one.
const PERIODS: [u64; 4] = [7, 28, 90, 365];
const SHORT_SECONDS: i64 = 180;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub youtube_id: String,
    pub title: String,
    pub handle: String,
    pub subscribers: Option<i64>,
    pub videos: i64,
    #[serde(skip)]
    pub started: String,
    #[serde(skip)]
    pub uploads: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum State {
    /// Public or unlisted since this local time.
    Live { at: String, listed: bool },
    /// Private until this local time.
    Scheduled(String),
    /// Private, or a stream that isn't over.
    Hidden,
}

#[derive(Debug, Clone)]
pub struct Upload {
    pub id: String,
    pub title: String,
    pub description: String,
    pub state: State,
    pub short: bool,
    pub views: Option<i64>,
    pub likes: Option<i64>,
    pub comments: Option<i64>,
}

#[derive(Debug, Clone, Default)]
pub struct Totals {
    pub shares: Option<i64>,
    pub followers_gained: Option<i64>,
    pub watch_hours: Option<f64>,
    pub avg_watched: Option<f64>,
}

#[derive(Debug, Default)]
pub struct Fetched {
    pub account: Account,
    pub uploads: Vec<Upload>,
    pub totals: HashMap<String, Totals>,
    /// 'short' or 'long', once YouTube has counted the video as one.
    pub kinds: HashMap<String, &'static str>,
    /// Subscribers won minus lost per day, oldest first. The last two or three days are missing.
    pub days: Vec<(String, i64)>,
    /// Total views of each video at the end of a past day.
    pub past_views: Vec<(String, HashMap<String, i64>)>,
    /// Set when the reports failed. Views, likes and comments are fine without them.
    pub warning: Option<String>,
}

pub fn account(google: &Google, access: &str) -> Result<Account> {
    let answer = google.data(access, "channels", &[("part", "snippet,statistics,contentDetails"), ("mine", "true")])?;
    let channel = &answer["items"][0];
    let Some(id) = channel["id"].as_str() else {
        return invalid("There is no YouTube channel on the account you chose. Pick the channel itself on Google's page.");
    };
    Ok(Account {
        youtube_id: id.into(),
        title: text(&channel["snippet"]["title"]),
        handle: text(&channel["snippet"]["customUrl"]),
        subscribers: count(&channel["statistics"]["subscriberCount"]),
        videos: count(&channel["statistics"]["videoCount"]).unwrap_or(0),
        started: text(&channel["snippet"]["publishedAt"]).chars().take(10).collect(),
        uploads: text(&channel["contentDetails"]["relatedPlaylists"]["uploads"]),
    })
}

/// `known` are the videos already linked to a post, so a deleted one is noticed.
pub fn fetch(google: &Google, access: &str, known: &[String], first: bool) -> Result<Fetched> {
    let account = account(google, access)?;
    let mut ids = upload_ids(google, access, &account.uploads)?;
    ids.extend(known.iter().cloned());
    // YouTube's own list can hold the same video twice.
    let mut seen = HashSet::new();
    ids.retain(|id| seen.insert(id.clone()));
    let mut uploads = Vec::new();
    for batch in ids.chunks(50) {
        let query = [("part", "snippet,contentDetails,status,statistics"), ("id", &batch.join(",")), ("maxResults", "50")];
        let answer = google.data(access, "videos", &query)?;
        uploads.extend(answer["items"].as_array().into_iter().flatten().map(upload));
    }
    let mut fetched = Fetched { account, uploads, ..Default::default() };
    let live: Vec<String> =
        fetched.uploads.iter().filter(|u| matches!(u.state, State::Live { .. })).map(|u| u.id.clone()).collect();
    let started = match NaiveDate::parse_from_str(&fetched.account.started, "%Y-%m-%d") {
        Ok(date) => date.to_string(),
        Err(_) => "2005-02-14".into(),
    };
    let videos = VideoReports { google, access, started: &started };
    let done = reports(&videos, &live, first, &mut fetched)
        .map_err(|error| ("Watch time and new subscribers are missing.", error))
        .and_then(|()| kinds(&videos, &live, &mut fetched).map_err(|error| ("Shorts are recognised by their length for now.", error)));
    match done {
        Err((_, AppError::SignedOut)) => return Err(AppError::SignedOut),
        Err((what, error)) => fetched.warning = Some(format!("{what} {error}")),
        Ok(()) => {}
    }
    Ok(fetched)
}

fn upload_ids(google: &Google, access: &str, playlist: &str) -> Result<Vec<String>> {
    let mut ids = Vec::new();
    let mut page = String::new();
    loop {
        let mut query = vec![("part", "contentDetails"), ("playlistId", playlist), ("maxResults", "50")];
        if !page.is_empty() {
            query.push(("pageToken", &page));
        }
        let answer = match google.data(access, "playlistItems", &query) {
            // A channel without a single upload has no list yet.
            Err(AppError::NotFound) if ids.is_empty() => return Ok(ids),
            answer => answer?,
        };
        let items = answer["items"].as_array().into_iter().flatten();
        ids.extend(items.filter_map(|i| i["contentDetails"]["videoId"].as_str()).map(str::to_string));
        page = text(&answer["nextPageToken"]);
        if page.is_empty() {
            return Ok(ids);
        }
    }
}

fn upload(item: &Value) -> Upload {
    let (snippet, status, statistics) = (&item["snippet"], &item["status"], &item["statistics"]);
    let seconds = seconds(item["contentDetails"]["duration"].as_str().unwrap_or(""));
    let running = matches!(snippet["liveBroadcastContent"].as_str(), Some("live" | "upcoming"));
    let state = match (status["privacyStatus"].as_str(), local_time(&snippet["publishedAt"]), local_time(&status["publishAt"])) {
        _ if running => State::Hidden,
        (Some(privacy @ ("public" | "unlisted")), Some(at), _) => State::Live { at, listed: privacy == "public" },
        (Some("private"), _, Some(at)) => State::Scheduled(at),
        _ => State::Hidden,
    };
    Upload {
        id: text(&item["id"]),
        title: text(&snippet["title"]),
        description: text(&snippet["description"]),
        state,
        short: (1..=SHORT_SECONDS).contains(&seconds),
        views: count(&statistics["viewCount"]),
        likes: count(&statistics["likeCount"]),
        comments: count(&statistics["commentCount"]),
    }
}

/// Reports on single videos, from the start of the channel to a given day.
struct VideoReports<'a> {
    google: &'a Google,
    access: &'a str,
    started: &'a str,
}

impl VideoReports<'_> {
    fn ask(&self, dimensions: &str, metrics: &str, end: &str, only: &[String]) -> Result<Vec<Vec<Value>>> {
        let most = REPORT_ROWS.to_string();
        let filter = format!("video=={}", only.join(","));
        let mut query = vec![
            ("ids", "channel==MINE"),
            ("startDate", self.started),
            ("endDate", end),
            ("dimensions", dimensions),
            ("metrics", metrics),
            ("sort", "-views"),
            ("maxResults", &most),
        ];
        if !only.is_empty() {
            query.push(("filters", &filter));
        }
        Ok(rows(&self.google.report(self.access, &query)?).cloned().collect())
    }

    fn all(&self, metrics: &str, end: &str, live: &[String]) -> Result<Vec<Vec<Value>>> {
        let mut found = self.ask("video", metrics, end, &[])?;
        // The report stops at the most watched videos. Ask for the others by name.
        if found.len() >= REPORT_ROWS {
            let have: HashSet<String> = found.iter().map(|r| text(&r[0])).collect();
            let rest: Vec<String> = live.iter().filter(|id| !have.contains(*id)).cloned().collect();
            for batch in rest.chunks(REPORT_ROWS) {
                found.extend(self.ask("video", metrics, end, batch)?);
            }
        }
        Ok(found)
    }
}

fn day(back: u64) -> String {
    let today = Local::now().date_naive();
    today.checked_sub_days(Days::new(back)).unwrap_or(today).to_string()
}

fn reports(videos: &VideoReports, live: &[String], first: bool, fetched: &mut Fetched) -> Result<()> {
    let year = day(366).max(videos.started.to_string());
    let answer = videos.google.report(
        videos.access,
        &[
            ("ids", "channel==MINE"),
            ("startDate", &year),
            ("endDate", &day(0)),
            ("dimensions", "day"),
            ("metrics", "subscribersGained,subscribersLost"),
            ("sort", "day"),
        ],
    )?;
    fetched.days = rows(&answer)
        .filter_map(|r| Some((r.first()?.as_str()?.to_string(), count(r.get(1)?)? - count(r.get(2)?)?)))
        .collect();

    let metrics = "views,shares,subscribersGained,estimatedMinutesWatched,averageViewPercentage";
    for row in videos.all(metrics, &day(0), live)? {
        let number = |i: usize| row.get(i).and_then(Value::as_f64);
        let round = |value: f64| (value * 100.0).round() / 100.0;
        let totals = Totals {
            shares: row.get(2).and_then(count),
            followers_gained: row.get(3).and_then(count),
            watch_hours: number(4).map(|minutes| round(minutes / 60.0)),
            avg_watched: number(5).map(round),
        };
        fetched.totals.insert(text(&row[0]), totals);
    }
    if first {
        for period in PERIODS {
            let end = day(period + 1);
            if end.as_str() >= videos.started {
                let views = videos.all("views", &end, live)?;
                let views = views.iter().filter_map(|r| Some((text(&r[0]), count(r.get(1)?)?))).collect();
                fetched.past_views.push((end, views));
            }
        }
    }
    Ok(())
}

/// Google refuses this report unless the videos are named, although its documentation says otherwise.
fn kinds(videos: &VideoReports, live: &[String], fetched: &mut Fetched) -> Result<()> {
    // Half the rows, because a video can come back once as each kind.
    for batch in live.chunks(REPORT_ROWS / 2) {
        // Sorted by views, so the first row of a video is how most people saw it.
        for row in videos.ask("video,creatorContentType", "views", &day(0), batch)? {
            let kind = match row.get(1).and_then(Value::as_str) {
                Some("SHORTS" | "shorts") => "short",
                Some("VIDEO_ON_DEMAND" | "videoOnDemand" | "LIVE_STREAM" | "liveStream") => "long",
                _ => continue,
            };
            fetched.kinds.entry(text(&row[0])).or_insert(kind);
        }
    }
    Ok(())
}

fn rows(answer: &Value) -> impl Iterator<Item = &Vec<Value>> {
    answer["rows"].as_array().into_iter().flatten().filter_map(Value::as_array).filter(|r| !r.is_empty())
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or("").to_string()
}

/// The Data API sends counts as text, the reports as numbers.
fn count(value: &Value) -> Option<i64> {
    value.as_i64().or_else(|| value.as_f64().map(|n| n.round() as i64)).or_else(|| value.as_str()?.parse().ok())
}

fn local_time(value: &Value) -> Option<String> {
    let time = DateTime::parse_from_rfc3339(value.as_str()?).ok()?;
    Some(time.with_timezone(&Local).format("%Y-%m-%dT%H:%M").to_string())
}

/// "PT1M5S" is 65. Unknown text is 0.
pub fn seconds(duration: &str) -> i64 {
    let (mut total, mut number) = (0, 0);
    for c in duration.chars() {
        let unit = match c {
            '0'..='9' => {
                number = number * 10 + i64::from(c as u8 - b'0');
                continue;
            }
            'D' => 86_400,
            'H' => 3_600,
            'M' => 60,
            'S' => 1,
            _ => 0,
        };
        total += number * unit;
        number = 0;
    }
    total
}
