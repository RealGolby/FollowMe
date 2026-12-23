//! Reads one Instagram account with a token the user makes in their own Meta app, so no sign-in page is needed.
//! https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login
use std::collections::HashMap;
use std::sync::Mutex;

use chrono::{Duration, Local, NaiveDate};
use serde_json::{Value, json};
use ureq::Agent;

use crate::error::{AppError, Result, invalid};
use crate::http::{agent, read};
use crate::platform::{Account, Fetched, State, Totals, Upload, count, local_time, round, text, time};
use crate::secrets::Secrets;
use crate::sync::Linked;

const NAME: &str = "Instagram";
const VERSION: &str = "v27.0";
/// The most requests Meta takes in one go.
const BATCH: usize = 50;
const REEL_METRICS: &str = "views,likes,comments,shares,saved,ig_reels_video_view_total_time";
const METRICS: &str = "views,likes,comments,shares,saved";
/// Meta has no daily follower counts from before this day.
const FOLLOWERS_SINCE: NaiveDate = NaiveDate::from_ymd_opt(2026, 7, 7).unwrap();
const TITLE_LENGTH: usize = 80;

/// A token that works, until the user has picked one of its accounts.
struct Pending {
    channel_id: String,
    token: String,
    accounts: Vec<Account>,
}

pub struct Instagram {
    agent: Agent,
    base: String,
    secrets: Secrets,
    pending: Mutex<Option<Pending>>,
}

impl Instagram {
    /// `test_server` replaces Meta's address during a test run.
    pub fn new(test: bool, test_server: Option<String>) -> Self {
        Self {
            agent: agent(test_server.is_some()),
            base: test_server.unwrap_or_else(|| "https://graph.facebook.com".into()),
            secrets: Secrets::new(test),
            pending: Mutex::new(None),
        }
    }

    pub fn save_token(&self, channel_id: &str, token: &str) -> Result<()> {
        self.secrets.set(&format!("instagram:{channel_id}"), token)
    }

    pub fn delete_token(&self, channel_id: &str) -> Result<()> {
        self.secrets.delete(&format!("instagram:{channel_id}"))
    }

    pub fn remember(&self, channel_id: &str, token: &str, accounts: &[Account]) -> Result<()> {
        let pending = Pending { channel_id: channel_id.into(), token: token.into(), accounts: accounts.to_vec() };
        *self.pending.lock().map_err(|_| AppError::LockPoisoned)? = Some(pending);
        Ok(())
    }

    pub fn remembered(&self, channel_id: &str, account_id: &str) -> Result<(String, Account)> {
        let pending = self.pending.lock().map_err(|_| AppError::LockPoisoned)?;
        let pending = pending.as_ref().filter(|p| p.channel_id == channel_id);
        match pending.and_then(|p| Some((p, p.accounts.iter().find(|a| a.id == account_id)?))) {
            Some((pending, account)) => Ok((pending.token.clone(), account.clone())),
            None => invalid("Paste the token again."),
        }
    }

    pub fn forget(&self) {
        if let Ok(mut pending) = self.pending.lock() {
            *pending = None;
        }
    }

    /// The accounts a token opens. Fails when it can't read statistics, because views would be missing later.
    pub fn accounts(&self, token: &str) -> Result<Vec<Account>> {
        if token.is_empty() || token.contains(|c: char| !c.is_ascii_graphic()) {
            return invalid("That isn't a token from Meta. Copy it again without any other text.");
        }
        let found = self.list(token, "me/assigned_instagram_accounts", "id,username").map_err(|error| match error {
            AppError::SignedOut(_) => AppError::Invalid("Meta doesn't accept this token. Copy it again, or generate a new one.".into()),
            other => other,
        })?;
        let ids: Vec<String> = found.iter().map(|a| text(&a["id"])).filter(|id| !id.is_empty()).collect();
        let Some(first) = ids.first() else {
            return invalid("This token opens no Instagram account. Generate a new one and tick your account on Meta's page.");
        };
        self.get(token, &format!("{first}/insights"), &[("metric", "views"), ("period", "day"), ("metric_type", "total_value")])?;
        ids.iter().map(|id| self.account(token, id)).collect()
    }

    fn account(&self, token: &str, id: &str) -> Result<Account> {
        let user = self.get(token, id, &[("fields", "username,name,followers_count,media_count")])?;
        let (username, name) = (text(&user["username"]), text(&user["name"]));
        Ok(Account {
            id: id.into(),
            title: if name.trim().is_empty() { username.clone() } else { name },
            handle: format!("@{username}"),
            followers: count(&user["followers_count"]),
            videos: count(&user["media_count"]).unwrap_or(0),
            page: format!("https://www.instagram.com/{username}/"),
        })
    }

    pub fn fetch(&self, channel_id: &str, link: &Linked) -> Result<Fetched> {
        let Some(token) = self.secrets.get(&format!("instagram:{channel_id}"))? else {
            return Err(AppError::SignedOut(NAME));
        };
        let (token, id) = (token.as_str(), link.account_id.as_str());
        let account = self.account(token, id)?;
        let fields = "id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count";
        let media = self.list(token, &format!("{id}/media"), fields)?;
        let mut fetched = Fetched { account, uploads: media.iter().filter_map(upload).collect(), ..Default::default() };

        let is_reel = |id: &str| media.iter().any(|m| m["id"] == id && m["media_product_type"] == "REELS");
        let wanted = fetched.uploads.iter().filter(|u| u.short || link.known.contains(&u.id));
        let (reels, others): (Vec<String>, Vec<String>) = wanted.map(|u| u.id.clone()).partition(|id| is_reel(id));
        match self.insights(token, reels, others) {
            Ok(insights) => {
                for upload in &mut fetched.uploads {
                    let Some(numbers) = insights.get(&upload.id) else { continue };
                    let number = |name: &str| numbers.get(name).copied();
                    let whole = |name: &str| number(name).map(|n| n.round() as i64);
                    upload.views = whole("views");
                    // Left out of the public counts when the account hides them.
                    upload.likes = upload.likes.or(whole("likes"));
                    upload.comments = upload.comments.or(whole("comments"));
                    let totals = Totals {
                        shares: whole("shares"),
                        saves: whole("saved"),
                        // Meta counts it in milliseconds.
                        watch_hours: number("ig_reels_video_view_total_time").map(|ms| round(ms / 3_600_000.0)),
                        ..Default::default()
                    };
                    fetched.totals.insert(upload.id.clone(), totals);
                }
            }
            Err(error @ AppError::SignedOut(_)) => return Err(error),
            Err(error) => fetched.warning = Some(format!("Views, shares, saves and watch time are missing. {error}")),
        }
        fetched.followers = self.followers(token, id, link.first);
        Ok(fetched)
    }

    /// The private numbers of each video by metric. One that has none, for example because it is older than
    /// the professional account, is left out.
    fn insights(&self, token: &str, reels: Vec<String>, others: Vec<String>) -> Result<HashMap<String, HashMap<String, f64>>> {
        let mut found = HashMap::new();
        let mut problem = None;
        let mut failed = Vec::new();
        // A reel gets a second chance with the basic metrics, in case Meta drops one of the others.
        for (metrics, ids) in [(REEL_METRICS, reels), (METRICS, others)] {
            let ids: Vec<String> = failed.drain(..).chain(ids).collect();
            for batch in ids.chunks(BATCH) {
                let requests: Vec<String> = batch.iter().map(|id| format!("{VERSION}/{id}/insights?metric={metrics}")).collect();
                for (id, answer) in batch.iter().zip(self.batch(token, &requests)?) {
                    match answer {
                        Ok(answer) => {
                            let metrics = answer["data"].as_array().into_iter().flatten();
                            let numbers = metrics.filter_map(|m| Some((text(&m["name"]), m["values"][0]["value"].as_f64()?)));
                            found.insert(id.clone(), numbers.collect());
                        }
                        Err(error @ (AppError::SignedOut(_) | AppError::Refused(_) | AppError::Busy)) => return Err(error),
                        Err(error) => {
                            problem = Some(error);
                            failed.push(id.clone());
                        }
                    }
                }
            }
        }
        match problem {
            Some(error) if found.is_empty() => Err(error),
            _ => Ok(found),
        }
    }

    /// The count at the end of each past day. Meta has it only for accounts with 100 followers or more.
    fn followers(&self, token: &str, id: &str, first: bool) -> Vec<(String, i64)> {
        let mut days = Vec::new();
        let mut until = Local::now();
        loop {
            let since = until - Duration::days(30);
            let (from, to) = (since.timestamp().to_string(), until.timestamp().to_string());
            let query = [
                ("metric", "active_follower_count"),
                ("period", "day"),
                ("metric_type", "time_series"),
                ("since", from.as_str()),
                ("until", to.as_str()),
            ];
            let Ok(answer) = self.get(token, &format!("{id}/insights"), &query) else { return days };
            for value in answer["data"][0]["values"].as_array().into_iter().flatten() {
                if let (Some(count), Some(end)) = (count(&value["value"]), time(&value["end_time"])) {
                    // A day ends in the morning of the next one here, because Meta counts in California's time.
                    days.push(((end - Duration::hours(12)).date_naive().to_string(), count));
                }
            }
            until = since;
            if !first || until.date_naive() < FOLLOWERS_SINCE {
                return days;
            }
        }
    }

    /// Every page of a list.
    fn list(&self, token: &str, path: &str, fields: &str) -> Result<Vec<Value>> {
        let mut items = Vec::new();
        let mut after = String::new();
        loop {
            let mut query = vec![("fields", fields), ("limit", "100")];
            if !after.is_empty() {
                query.push(("after", after.as_str()));
            }
            let answer = self.get(token, path, &query)?;
            items.extend(answer["data"].as_array().into_iter().flatten().cloned());
            // The link to the next page holds the token, so only its position is used.
            let next = text(&answer["paging"]["cursors"]["after"]);
            if answer["paging"]["next"].is_null() || next.is_empty() || next == after {
                return Ok(items);
            }
            after = next;
        }
    }

    fn get(&self, token: &str, path: &str, query: &[(&str, &str)]) -> Result<Value> {
        let url = format!("{}/{VERSION}/{path}", self.base);
        let request = self.agent.get(&url).query_pairs(query.iter().copied()).header("Authorization", format!("Bearer {token}"));
        let (status, answer) = read(NAME, request.call())?;
        if status == 200 { Ok(answer) } else { Err(problem(&answer["error"])) }
    }

    /// Several requests in one. Each has its own answer, in the same order.
    fn batch(&self, token: &str, urls: &[String]) -> Result<Vec<Result<Value>>> {
        let requests: Vec<Value> = urls.iter().map(|url| json!({ "method": "GET", "relative_url": url })).collect();
        let requests = Value::from(requests).to_string();
        let form = [("batch", requests.as_str()), ("include_headers", "false"), ("access_token", token)];
        let (status, answers) = read(NAME, self.agent.post(&format!("{}/{VERSION}/", self.base)).send_form(form))?;
        let Some(answers) = answers.as_array().filter(|a| status == 200 && a.len() == urls.len()) else {
            return Err(problem(&answers["error"]));
        };
        let one = |answer: &Value| {
            let body: Value = serde_json::from_str(answer["body"].as_str().unwrap_or("")).unwrap_or_default();
            // Null when Meta ran out of time for this one.
            if answer["code"] == 200 { Ok(body) } else { Err(problem(&body["error"])) }
        };
        Ok(answers.iter().map(one).collect())
    }
}

/// https://developers.facebook.com/docs/graph-api/guides/error-handling
fn problem(error: &Value) -> AppError {
    let message = error["error_user_msg"].as_str().or(error["message"].as_str()).unwrap_or("Something went wrong there.");
    match error["code"].as_i64().unwrap_or(0) {
        102 | 190 => AppError::SignedOut(NAME),
        4 | 17 | 32 | 613 | 80_002 => AppError::Busy,
        10 if message.contains("business or creator") => {
            AppError::Refused("This is a personal account. Switch it to a creator account in Instagram's settings first.".into())
        }
        10 | 200..=299 => AppError::Refused(format!(
            "The token is missing a permission. Add instagram_manage_insights in your Meta app, then generate a new token. Meta says: {message}"
        )),
        _ => AppError::Invalid(format!("Instagram answered: {message}")),
    }
}

fn upload(media: &Value) -> Option<Upload> {
    let video = media["media_type"] == "VIDEO";
    let at = local_time(&media["timestamp"])?;
    let caption = text(&media["caption"]);
    Some(Upload {
        id: media["id"].as_str()?.into(),
        url: text(&media["permalink"]),
        title: title(&caption).unwrap_or_else(|| format!("Reel from {}", &at[..10])),
        titled: false,
        description: caption,
        state: State::Live { at, listed: video },
        short: video,
        views: None,
        likes: count(&media["like_count"]),
        comments: count(&media["comments_count"]),
    })
}

/// Instagram has no titles, so the first line of the caption stands in for one, without the hashtags after it.
pub fn title(caption: &str) -> Option<String> {
    let line = caption.lines().find_map(|line| {
        let mut words: Vec<&str> = line.split_whitespace().collect();
        while words.last().is_some_and(|w| w.starts_with('#')) {
            words.pop();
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
