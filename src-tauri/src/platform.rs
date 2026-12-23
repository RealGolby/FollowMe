//! What a platform tells about one channel, in the same shape for all of them.
use std::collections::HashMap;

use chrono::{DateTime, Local};
use serde::Serialize;
use serde_json::Value;

const TITLE_LENGTH: usize = 80;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub title: String,
    pub handle: String,
    pub followers: Option<i64>,
    pub videos: i64,
    #[serde(skip)]
    pub page: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum State {
    /// Up since this local time. Only a listed one is imported, the others are matched with posts that link to them.
    Live { at: String, listed: bool },
    /// Private until this local time.
    Scheduled(String),
    /// Private, or a stream that isn't over.
    Hidden,
}

#[derive(Debug, Clone)]
pub struct Upload {
    pub id: String,
    pub url: String,
    pub title: String,
    /// False where posts have no title of their own. `title` is then the start of the caption.
    pub titled: bool,
    pub description: String,
    pub state: State,
    pub short: bool,
    pub views: Option<i64>,
    pub likes: Option<i64>,
    pub comments: Option<i64>,
}

impl Upload {
    /// The end of the link, which is the same in every form the link can have.
    pub fn is_at(&self, url: &str) -> bool {
        let code = self.url.trim_end_matches('/').rsplit('/').next().unwrap_or("");
        !code.is_empty() && url.contains(code)
    }
}

#[derive(Debug, Clone, Default)]
pub struct Totals {
    pub shares: Option<i64>,
    pub saves: Option<i64>,
    pub followers_gained: Option<i64>,
    pub watch_hours: Option<f64>,
    pub avg_watched: Option<f64>,
}

#[derive(Debug, Default)]
pub struct Fetched {
    pub account: Account,
    pub uploads: Vec<Upload>,
    pub totals: HashMap<String, Totals>,
    /// 'short' or 'long', once the platform has counted the video as one.
    pub kinds: HashMap<String, &'static str>,
    /// Followers at the end of past days.
    pub followers: Vec<(String, i64)>,
    /// Total views of each video at the end of a past day.
    pub past_views: Vec<(String, HashMap<String, i64>)>,
    /// Set when only the private statistics failed. The public counts are fine without them.
    pub warning: Option<String>,
}

pub fn text(value: &Value) -> String {
    value.as_str().unwrap_or("").to_string()
}

/// Some answers hold counts as text, others as numbers.
pub fn count(value: &Value) -> Option<i64> {
    value.as_i64().or_else(|| value.as_f64().map(|n| n.round() as i64)).or_else(|| value.as_str()?.parse().ok())
}

pub fn round(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

pub fn time(value: &Value) -> Option<DateTime<Local>> {
    let text = value.as_str()?;
    // Meta leaves out the colon in "+0000".
    let time = DateTime::parse_from_rfc3339(text).or_else(|_| DateTime::parse_from_str(text, "%Y-%m-%dT%H:%M:%S%z"));
    Some(time.ok()?.with_timezone(&Local))
}

pub fn local_time(value: &Value) -> Option<String> {
    Some(time(value)?.format("%Y-%m-%dT%H:%M").to_string())
}

/// A hashtag can stick to the word before it, as in "wow😎#minecraft".
pub fn before_hashtag(word: &str) -> &str {
    let tag = word.match_indices('#').find(|(i, _)| word[i + 1..].starts_with(char::is_alphabetic));
    tag.map_or(word, |(i, _)| &word[..i])
}

/// Where posts have no titles, the first line of the caption stands in for one, without the hashtags after it.
pub fn caption_title(caption: &str) -> Option<String> {
    let line = caption.lines().find_map(|line| {
        let mut words: Vec<&str> = line.split_whitespace().collect();
        while let Some(word) = words.pop() {
            let start = before_hashtag(word);
            if !word.starts_with('#') {
                words.extend((!start.is_empty()).then_some(start));
                break;
            }
        }
        words.iter().any(|w| w.contains(char::is_alphanumeric)).then(|| words.join(" "))
    })?;
    if line.chars().count() <= TITLE_LENGTH {
        return Some(line);
    }
    let start: String = line.chars().take(TITLE_LENGTH).collect();
    let whole_words = start.rsplit_once(' ').map_or(start.as_str(), |(words, _)| words);
    Some(format!("{}…", whole_words.trim_end_matches(|c: char| !c.is_alphanumeric())))
}
