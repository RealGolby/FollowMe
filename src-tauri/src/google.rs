//! Google sign-in for a desktop app: the browser, a one-time local address and PKCE.
//! https://developers.google.com/identity/protocols/oauth2/native-app
use base64::Engine;
use base64::prelude::BASE64_URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use ureq::Agent;
use url::Url;

use crate::error::{AppError, Result, invalid};
use crate::http::{agent, read};
use crate::secrets::Secrets;
use crate::signin::{Answer, BrowserSignIn, Request, Tokens};

const NAME: &str = "Google";
const CLIENT_KEY: &str = "google-client";
/// Read-only on purpose. FollowMe can't change anything on a channel.
const SCOPES: [&str; 2] =
    ["https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/yt-analytics.readonly"];

#[derive(Serialize, Deserialize)]
struct Client {
    id: String,
    secret: String,
}

struct Urls {
    auth: String,
    token: String,
    revoke: String,
    data: String,
    reports: String,
}

pub struct Google {
    agent: Agent,
    urls: Urls,
    secrets: Secrets,
    pub browser: BrowserSignIn,
}

impl Google {
    /// `test_server` replaces every Google address during a test run.
    pub fn new(test: bool, test_server: Option<String>) -> Self {
        let urls = match &test_server {
            Some(base) => Urls {
                auth: format!("{base}/auth"),
                token: format!("{base}/token"),
                revoke: format!("{base}/revoke"),
                data: format!("{base}/youtube/v3"),
                reports: format!("{base}/v2/reports"),
            },
            None => Urls {
                auth: "https://accounts.google.com/o/oauth2/v2/auth".into(),
                token: "https://oauth2.googleapis.com/token".into(),
                revoke: "https://oauth2.googleapis.com/revoke".into(),
                data: "https://www.googleapis.com/youtube/v3".into(),
                reports: "https://youtubeanalytics.googleapis.com/v2/reports".into(),
            },
        };
        Self {
            agent: agent(test_server.is_some()),
            urls,
            secrets: Secrets::new(test),
            browser: BrowserSignIn::new(NAME, "/", test_server.is_some()),
        }
    }

    pub fn has_client(&self) -> Result<bool> {
        Ok(self.secrets.get(CLIENT_KEY)?.is_some())
    }

    pub fn save_client(&self, id: &str, secret: &str) -> Result<()> {
        let (id, secret) = (id.trim(), secret.trim());
        if !id.ends_with(".apps.googleusercontent.com") || id.contains(char::is_whitespace) {
            return invalid("The client ID ends with .apps.googleusercontent.com. Copy it again from Google.");
        }
        if secret.is_empty() || secret.contains(char::is_whitespace) {
            return invalid("Copy the client secret from Google too.");
        }
        let client = serde_json::json!({ "id": id, "secret": secret });
        self.secrets.set(CLIENT_KEY, &client.to_string())
    }

    /// Reads the file Google offers right after creating the client.
    pub fn import_client(&self, json: &str) -> Result<()> {
        let file: Value = serde_json::from_str(json).unwrap_or_default();
        if file.get("web").is_some() {
            return invalid("That file is for a web application. Create a client of the type Desktop app.");
        }
        match (file["installed"]["client_id"].as_str(), file["installed"]["client_secret"].as_str()) {
            (Some(id), Some(secret)) => self.save_client(id, secret),
            _ => invalid("That isn't the client file from Google. Its name starts with client_secret."),
        }
    }

    fn client(&self) -> Result<Client> {
        let saved = self.secrets.get(CLIENT_KEY)?;
        match saved.and_then(|json| serde_json::from_str(&json).ok()) {
            Some(client) => Ok(client),
            None => invalid("Set up Google access first."),
        }
    }

    pub fn save_token(&self, channel_id: &str, token: &str) -> Result<()> {
        self.secrets.set(&format!("youtube:{channel_id}"), token)
    }

    pub fn delete_token(&self, channel_id: &str) -> Result<()> {
        self.secrets.delete(&format!("youtube:{channel_id}"))
    }

    pub fn sign_in(&self, show_link: impl FnOnce(&str)) -> Result<Tokens> {
        let client = self.client()?;
        let link = |request: &Request| {
            let challenge = BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(request.verifier.as_bytes()));
            let query = [
                ("client_id", client.id.as_str()),
                ("redirect_uri", &request.redirect),
                ("response_type", "code"),
                ("scope", &SCOPES.join(" ")),
                ("code_challenge", &challenge),
                ("code_challenge_method", "S256"),
                ("state", &request.state),
                ("access_type", "offline"),
                // Always asks which account, because the channels belong to different ones.
                ("prompt", "select_account consent"),
            ];
            Url::parse_with_params(&self.urls.auth, query).map_err(|error| AppError::Invalid(error.to_string()))
        };
        let Answer { code, request } = self.browser.ask(link, show_link)?;
        let answer = self.token(&[
            ("client_id", &client.id),
            ("client_secret", &client.secret),
            ("code", &code),
            ("code_verifier", &request.verifier),
            ("grant_type", "authorization_code"),
            ("redirect_uri", &request.redirect),
        ])?;
        let granted: Vec<&str> = answer["scope"].as_str().unwrap_or("").split(' ').collect();
        if SCOPES.iter().any(|scope| !granted.contains(scope)) {
            return invalid("FollowMe needs both YouTube permissions. Tick both boxes on Google's page.");
        }
        tokens(&answer)
    }

    /// A fresh short-lived token for one channel.
    pub fn access(&self, channel_id: &str) -> Result<String> {
        let Some(refresh) = self.secrets.get(&format!("youtube:{channel_id}"))? else {
            return Err(AppError::SignedOut(NAME));
        };
        let client = self.client()?;
        let answer = self.token(&[
            ("client_id", &client.id),
            ("client_secret", &client.secret),
            ("refresh_token", &refresh),
            ("grant_type", "refresh_token"),
        ])?;
        let tokens = tokens(&answer)?;
        if let Some(newer) = tokens.refresh {
            self.save_token(channel_id, &newer)?;
        }
        Ok(tokens.access)
    }

    /// Ends the sign-in at Google. It may already have ended there, which is just as good.
    pub fn revoke(&self, channel_id: &str) -> Result<()> {
        if let Some(token) = self.secrets.get(&format!("youtube:{channel_id}"))? {
            read(NAME, self.agent.post(&self.urls.revoke).send_form([("token", token.as_str())]))?;
        }
        self.delete_token(channel_id)
    }

    fn token(&self, form: &[(&str, &str)]) -> Result<Value> {
        let (status, answer) = read(NAME, self.agent.post(&self.urls.token).send_form(form.iter().copied()))?;
        if status == 200 {
            return Ok(answer);
        }
        match answer["error"].as_str().unwrap_or("") {
            "invalid_grant" => Err(AppError::SignedOut(NAME)),
            "invalid_client" | "unauthorized_client" | "deleted_client" => {
                invalid("Google doesn't know this client ID and secret. Set up Google access again in Settings.")
            }
            other => invalid(format!("Google refused the sign-in: {}", answer["error_description"].as_str().unwrap_or(other))),
        }
    }

    pub fn data(&self, access: &str, resource: &str, query: &[(&str, &str)]) -> Result<Value> {
        self.get(&format!("{}/{resource}", self.urls.data), "YouTube Data API v3", access, query)
    }

    pub fn report(&self, access: &str, query: &[(&str, &str)]) -> Result<Value> {
        self.get(&self.urls.reports, "YouTube Analytics API", access, query)
    }

    fn get(&self, url: &str, api: &str, access: &str, query: &[(&str, &str)]) -> Result<Value> {
        let request = self.agent.get(url).query_pairs(query.iter().copied()).header("Authorization", format!("Bearer {access}"));
        let (status, answer) = read(NAME, request.call())?;
        let error = &answer["error"];
        let is = |reason: &str| {
            let lists = [&error["errors"], &error["details"]];
            lists.iter().filter_map(|l| l.as_array()).flatten().any(|e| e["reason"] == reason)
        };
        match status {
            200 => Ok(answer),
            401 => Err(AppError::SignedOut(NAME)),
            404 => Err(AppError::NotFound),
            _ if is("accessNotConfigured") || is("SERVICE_DISABLED") => {
                invalid(format!("Turn on the {api} in your Google project, wait a few minutes and sync again."))
            }
            _ if is("quotaExceeded") || is("dailyLimitExceeded") => {
                invalid("Google's daily limit for your project is used up. Syncing works again tomorrow.")
            }
            _ => invalid(format!("The {api} answered: {}", error["message"].as_str().unwrap_or("something went wrong"))),
        }
    }
}

fn tokens(answer: &Value) -> Result<Tokens> {
    let text = |key: &str| answer[key].as_str().map(str::to_string);
    match text("access_token") {
        Some(access) => Ok(Tokens { access, refresh: text("refresh_token") }),
        None => invalid("Google's answer had no sign-in in it. Try again."),
    }
}
