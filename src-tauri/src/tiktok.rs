//! Reads one TikTok account through a sandbox of the user's own TikTok app, which needs no review.
//! https://developers.tiktok.com/doc/login-kit-desktop and https://developers.tiktok.com/doc/tiktok-api-v2-video-list
use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use ureq::Agent;
use url::Url;

use crate::error::{AppError, Result, invalid};
use crate::http::{agent, read};
use crate::platform::{Account, Fetched, State, Totals, Upload, caption_title, count, text};
use crate::secrets::Secrets;
use crate::signin::{BrowserSignIn, Request, Tokens};

const NAME: &str = "TikTok";
const CLIENT_KEY: &str = "tiktok-client";
const UNKNOWN_CLIENT: &str = "TikTok doesn't know this client key and secret. Copy both again from Credentials in the sandbox.";
/// Read-only on purpose. FollowMe can't change anything on an account.
const SCOPES: [&str; 4] = ["user.info.basic", "user.info.profile", "user.info.stats", "video.list"];
const USER_FIELDS: &str = "open_id,display_name,username,follower_count,video_count";
const VIDEO_FIELDS: &str =
    "id,title,video_description,create_time,duration,share_url,view_count,like_count,comment_count,share_count";
/// The most videos TikTok gives at once.
const PAGE: usize = 20;
/// As on YouTube, so that a video is a short one on both or on neither.
const SHORT_SECONDS: i64 = 180;

#[derive(Serialize, Deserialize)]
struct Client {
    key: String,
    secret: String,
}

pub struct TikTok {
    agent: Agent,
    login: String,
    api: String,
    secrets: Secrets,
    pub browser: BrowserSignIn,
}

impl TikTok {
    /// `test_server` replaces every TikTok address during a test run.
    pub fn new(test: bool, test_server: Option<String>) -> Self {
        let stand_in = test_server.is_some();
        let (login, api) = match test_server {
            Some(base) => (format!("{base}/v2/auth/authorize/"), base),
            None => ("https://www.tiktok.com/v2/auth/authorize/".into(), "https://open.tiktokapis.com".into()),
        };
        Self {
            agent: agent(stand_in),
            login,
            api,
            secrets: Secrets::new(test),
            browser: BrowserSignIn::new(NAME, "/callback/", stand_in),
        }
    }

    pub fn has_client(&self) -> Result<bool> {
        Ok(self.secrets.get(CLIENT_KEY)?.is_some())
    }

    pub fn save_client(&self, key: &str, secret: &str) -> Result<()> {
        let (key, secret) = (key.trim(), secret.trim());
        let copied = |text: &str| !text.is_empty() && text.chars().all(|c| c.is_ascii_alphanumeric());
        if !copied(key) || !copied(secret) {
            return invalid("Copy the client key and the client secret from TikTok again, without any other text.");
        }
        if key == secret {
            return invalid("These are the same. Copy the client key and the client secret one after the other.");
        }
        self.checked(Client { key: key.into(), secret: secret.into() }).map(|_| ())
    }

    /// Saves the client once TikTok knows it. TikTok's own page only says "client_key" when something is wrong with it.
    fn checked(&self, client: Client) -> Result<Client> {
        let client = if self.knows(&client.key, &client.secret)? {
            client
        } else if self.knows(&client.secret, &client.key)? {
            Client { key: client.secret, secret: client.key }
        } else {
            return invalid(UNKNOWN_CLIENT);
        };
        self.secrets.set(CLIENT_KEY, &json!(client).to_string())?;
        Ok(client)
    }

    /// Asks to renew a sign-in that doesn't exist. TikTok checks the client first.
    fn knows(&self, key: &str, secret: &str) -> Result<bool> {
        let form = [("client_key", key), ("client_secret", secret), ("grant_type", "refresh_token"), ("refresh_token", "check")];
        let (_, answer) = read(NAME, self.agent.post(&format!("{}/v2/oauth/token/", self.api)).send_form(form))?;
        Ok(answer["error"] != "invalid_client")
    }

    fn client(&self) -> Result<Client> {
        let saved = self.secrets.get(CLIENT_KEY)?;
        match saved.and_then(|json| serde_json::from_str(&json).ok()) {
            Some(client) => Ok(client),
            None => invalid("Set up TikTok access first."),
        }
    }

    pub fn save_token(&self, channel_id: &str, token: &str) -> Result<()> {
        self.secrets.set(&format!("tiktok:{channel_id}"), token)
    }

    pub fn sign_in(&self, show_link: impl FnOnce(&str)) -> Result<Tokens> {
        let client = self.checked(self.client()?)?;
        let link = |request: &Request| {
            // Hexadecimal, unlike everywhere else.
            let challenge: String = Sha256::digest(request.verifier.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
            let query = [
                ("client_key", client.key.as_str()),
                ("response_type", "code"),
                ("scope", &SCOPES.join(",")),
                ("redirect_uri", &request.redirect),
                ("state", &request.state),
                ("code_challenge", &challenge),
                ("code_challenge_method", "S256"),
            ];
            Url::parse_with_params(&self.login, query).map_err(|error| AppError::Invalid(error.to_string()))
        };
        let answer = self.browser.ask(link, show_link)?;
        let (tokens, granted) = self.token(&[
            ("client_key", &client.key),
            ("client_secret", &client.secret),
            ("code", &answer.code),
            ("grant_type", "authorization_code"),
            ("redirect_uri", &answer.request.redirect),
            ("code_verifier", &answer.request.verifier),
        ])?;
        let granted: Vec<&str> = granted.split(',').map(str::trim).collect();
        if SCOPES.iter().any(|scope| !granted.contains(scope)) {
            return invalid("FollowMe needs all the permissions it asks for. Leave them turned on on TikTok's page.");
        }
        Ok(tokens)
    }

    /// A fresh short-lived token for one channel.
    pub fn access(&self, channel_id: &str) -> Result<String> {
        let Some(refresh) = self.secrets.get(&format!("tiktok:{channel_id}"))? else {
            return Err(AppError::SignedOut(NAME));
        };
        let client = self.client()?;
        let (tokens, _) = self.token(&[
            ("client_key", &client.key),
            ("client_secret", &client.secret),
            ("grant_type", "refresh_token"),
            ("refresh_token", &refresh),
        ])?;
        // Each renewal replaces the token that the next one needs.
        if let Some(newer) = tokens.refresh {
            self.save_token(channel_id, &newer)?;
        }
        Ok(tokens.access)
    }

    /// Ends the sign-in at TikTok. It may already have ended there, which is just as good.
    pub fn revoke(&self, channel_id: &str) -> Result<()> {
        match self.access(channel_id) {
            Ok(access) => {
                let client = self.client()?;
                let form = [("client_key", client.key.as_str()), ("client_secret", &client.secret), ("token", &access)];
                read(NAME, self.agent.post(&format!("{}/v2/oauth/revoke/", self.api)).send_form(form))?;
            }
            Err(error @ AppError::Offline(_)) => return Err(error),
            Err(_) => {}
        }
        self.secrets.delete(&format!("tiktok:{channel_id}"))
    }

    /// The tokens, and the permissions that came with them.
    fn token(&self, form: &[(&str, &str)]) -> Result<(Tokens, String)> {
        let request = self.agent.post(&format!("{}/v2/oauth/token/", self.api)).send_form(form.iter().copied());
        let (status, answer) = read(NAME, request)?;
        // Errors can come with status 200 here, so only a token counts as success.
        if let Some(access) = answer["access_token"].as_str() {
            let tokens = Tokens { access: access.into(), refresh: answer["refresh_token"].as_str().map(str::to_string) };
            return Ok((tokens, text(&answer["scope"])));
        }
        match answer["error"].as_str().unwrap_or("") {
            "invalid_grant" => Err(AppError::SignedOut(NAME)),
            "invalid_client" => invalid(UNKNOWN_CLIENT),
            _ if status == 429 => Err(AppError::Busy(NAME)),
            other => {
                let why = answer["error_description"].as_str().unwrap_or(if other.is_empty() { "try again later" } else { other });
                invalid(format!("TikTok refused the sign-in: {why}"))
            }
        }
    }

    pub fn account(&self, access: &str) -> Result<Account> {
        let url = format!("{}/v2/user/info/", self.api);
        let request = self.agent.get(&url).query("fields", USER_FIELDS).header("Authorization", format!("Bearer {access}"));
        let user = data(read(NAME, request.call())?)?["user"].take();
        let (id, name, username) = (text(&user["open_id"]), text(&user["display_name"]), text(&user["username"]));
        if id.is_empty() {
            return invalid("TikTok didn't say which account this is. Try again.");
        }
        Ok(Account {
            id,
            title: if name.trim().is_empty() { username.clone() } else { name },
            handle: format!("@{username}"),
            followers: count(&user["follower_count"]),
            videos: count(&user["video_count"]).unwrap_or(0),
            page: format!("https://www.tiktok.com/@{username}"),
        })
    }

    pub fn fetch(&self, access: &str) -> Result<Fetched> {
        let account = self.account(access)?;
        let mut fetched = Fetched::default();
        let mut cursor = Value::Null;
        loop {
            let mut wanted = json!({ "max_count": PAGE });
            if !cursor.is_null() {
                wanted["cursor"] = cursor.clone();
            }
            let request = self.agent.post(&format!("{}/v2/video/list/", self.api)).query("fields", VIDEO_FIELDS);
            let request = request.header("Authorization", format!("Bearer {access}")).header("Content-Type", "application/json");
            let page = data(read(NAME, request.send(wanted.to_string()))?)?;
            for video in page["videos"].as_array().into_iter().flatten() {
                let Some(upload) = upload(video, &account.page) else { continue };
                let totals = Totals { shares: count(&video["share_count"]), ..Default::default() };
                fetched.totals.insert(upload.id.clone(), totals);
                fetched.uploads.push(upload);
            }
            let next = page["cursor"].clone();
            if page["has_more"] != true || next.is_null() || next == cursor {
                break;
            }
            cursor = next;
        }
        fetched.account = account;
        Ok(fetched)
    }
}

/// https://developers.tiktok.com/doc/tiktok-api-v2-error-handling
fn data((status, mut answer): (u16, Value)) -> Result<Value> {
    let error = &answer["error"];
    match error["code"].as_str().unwrap_or("") {
        "ok" if status == 200 => Ok(answer["data"].take()),
        "access_token_invalid" => Err(AppError::SignedOut(NAME)),
        "scope_not_authorized" | "scope_permission_missed" => {
            Err(AppError::Refused("TikTok doesn't let FollowMe read this. Sign in again and leave every permission turned on.".into()))
        }
        "rate_limit_exceeded" => Err(AppError::Busy(NAME)),
        code => {
            let message = error["message"].as_str().filter(|m| !m.is_empty());
            let why = message.or((!code.is_empty()).then_some(code)).unwrap_or("something went wrong there, try again later");
            invalid(format!("TikTok answered: {why}"))
        }
    }
}

pub fn upload(video: &Value, page: &str) -> Option<Upload> {
    let id = video["id"].as_str()?;
    let at = DateTime::from_timestamp(count(&video["create_time"])?, 0)?.with_timezone(&Local);
    let at = at.format("%Y-%m-%dT%H:%M").to_string();
    let caption = [&video["video_description"], &video["title"]].map(text).into_iter().find(|t| !t.trim().is_empty());
    let caption = caption.unwrap_or_default();
    let seconds = count(&video["duration"]);
    Some(Upload {
        id: id.into(),
        // The link TikTok sends has the name of the app in it.
        url: format!("{page}/video/{id}"),
        title: caption_title(&caption).unwrap_or_else(|| format!("TikTok from {}", &at[..10])),
        titled: false,
        description: caption,
        // Only photos have no length.
        state: State::Live { at, listed: seconds != Some(0) },
        short: seconds.is_none_or(|s| s <= SHORT_SECONDS),
        views: count(&video["view_count"]),
        likes: count(&video["like_count"]),
        comments: count(&video["comment_count"]),
    })
}
