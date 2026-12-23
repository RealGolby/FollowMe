//! Google sign-in for a desktop app: the browser, a one-time local address and PKCE.
//! https://developers.google.com/identity/protocols/oauth2/native-app
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine;
use base64::prelude::BASE64_URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use ureq::Agent;
use ureq::http::Response;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use url::Url;

use crate::error::{AppError, Result, invalid};
use crate::secrets::Secrets;

const CLIENT_KEY: &str = "google-client";
/// Read-only on purpose. FollowMe can't change anything on a channel.
const SCOPES: [&str; 2] =
    ["https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/yt-analytics.readonly"];
const SIGN_IN_TIME: Duration = Duration::from_secs(300);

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

/// Signed in, but not connected until the user has confirmed that it is the right channel.
pub struct Pending {
    pub channel_id: String,
    pub refresh_token: String,
    pub account: crate::youtube::Account,
}

pub struct Google {
    agent: Agent,
    urls: Urls,
    test: bool,
    secrets: Secrets,
    /// Counts sign-ins. A newer one, or a cancel, ends the one before it.
    attempt: AtomicU64,
    pub pending: Mutex<Option<Pending>>,
    /// Two syncs at once would import the same video twice.
    pub syncing: Mutex<()>,
}

pub struct Tokens {
    pub access: String,
    pub refresh: Option<String>,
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
        // Windows' own TLS and certificates, so antivirus and company proxies keep working.
        let tls = TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build();
        let config = Agent::config_builder()
            .tls_config(tls)
            .https_only(test_server.is_none())
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(30)))
            .build();
        Self {
            agent: config.into(),
            urls,
            test: test_server.is_some(),
            secrets: Secrets::new(test),
            attempt: AtomicU64::new(0),
            pending: Mutex::new(None),
            syncing: Mutex::new(()),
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

    pub fn cancel(&self) {
        self.attempt.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut pending) = self.pending.lock() {
            *pending = None;
        }
    }

    /// Opens Google's page in the browser and waits until the user is done there.
    pub fn sign_in(&self, show_link: impl FnOnce(&str)) -> Result<Tokens> {
        let client = self.client()?;
        self.cancel();
        let attempt = self.attempt.load(Ordering::SeqCst);
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let redirect = format!("http://127.0.0.1:{}", listener.local_addr()?.port());
        let random = || uuid::Uuid::new_v4().simple().to_string();
        let state = random();
        let verifier = random() + &random();
        let challenge = BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let link = Url::parse_with_params(
            &self.urls.auth,
            [
                ("client_id", client.id.as_str()),
                ("redirect_uri", &redirect),
                ("response_type", "code"),
                ("scope", &SCOPES.join(" ")),
                ("code_challenge", &challenge),
                ("code_challenge_method", "S256"),
                ("state", &state),
                ("access_type", "offline"),
                // Always asks which account, because the channels belong to different ones.
                ("prompt", "select_account consent"),
            ],
        )
        .map_err(|error| AppError::Invalid(error.to_string()))?;
        show_link(link.as_str());
        if !self.test {
            open::that_detached(link.as_str())?;
        }
        let code = self.wait_for_code(&listener, &state, attempt)?;
        let answer = self.token(&[
            ("client_id", &client.id),
            ("client_secret", &client.secret),
            ("code", &code),
            ("code_verifier", &verifier),
            ("grant_type", "authorization_code"),
            ("redirect_uri", &redirect),
        ])?;
        let granted: Vec<&str> = answer["scope"].as_str().unwrap_or("").split(' ').collect();
        if SCOPES.iter().any(|scope| !granted.contains(scope)) {
            return invalid("FollowMe needs both YouTube permissions. Tick both boxes on Google's page.");
        }
        tokens(&answer)
    }

    fn wait_for_code(&self, listener: &TcpListener, state: &str, attempt: u64) -> Result<String> {
        listener.set_nonblocking(true)?;
        let deadline = Instant::now() + SIGN_IN_TIME;
        loop {
            if self.attempt.load(Ordering::SeqCst) != attempt {
                return invalid("The sign-in was cancelled.");
            }
            if Instant::now() > deadline {
                return invalid("The sign-in took longer than five minutes. Try again.");
            }
            match listener.accept() {
                Ok((stream, _)) => {
                    if let Some(answer) = read_answer(stream, state) {
                        return answer;
                    }
                }
                Err(error) if error.kind() == ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(100)),
                Err(error) => return Err(error.into()),
            }
        }
    }

    /// A fresh short-lived token for one channel.
    pub fn access(&self, channel_id: &str) -> Result<String> {
        let Some(refresh) = self.secrets.get(&format!("youtube:{channel_id}"))? else {
            return Err(AppError::SignedOut);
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
            read(self.agent.post(&self.urls.revoke).send_form([("token", token.as_str())]))?;
        }
        self.delete_token(channel_id)
    }

    fn token(&self, form: &[(&str, &str)]) -> Result<Value> {
        let (status, answer) = read(self.agent.post(&self.urls.token).send_form(form.iter().copied()))?;
        if status == 200 {
            return Ok(answer);
        }
        match answer["error"].as_str().unwrap_or("") {
            "invalid_grant" => Err(AppError::SignedOut),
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
        let (status, answer) = read(request.call())?;
        let error = &answer["error"];
        let is = |reason: &str| {
            let lists = [&error["errors"], &error["details"]];
            lists.iter().filter_map(|l| l.as_array()).flatten().any(|e| e["reason"] == reason)
        };
        match status {
            200 => Ok(answer),
            401 => Err(AppError::SignedOut),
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

fn read(result: std::result::Result<Response<ureq::Body>, ureq::Error>) -> Result<(u16, Value)> {
    let mut response = result.map_err(|_| AppError::Offline)?;
    let status = response.status().as_u16();
    let body = response.body_mut().read_to_string().map_err(|_| AppError::Offline)?;
    Ok((status, serde_json::from_str(&body).unwrap_or_default()))
}

/// None for requests that aren't Google's answer, such as the browser asking for an icon.
fn read_answer(stream: TcpStream, state: &str) -> Option<Result<String>> {
    // Windows hands over the listener's non-blocking mode.
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    // The whole request has to be read, or closing the connection could swallow the answer.
    let mut request = String::new();
    let mut reader = BufReader::new((&stream).take(65_536));
    while !request.ends_with("\r\n\r\n") && reader.read_line(&mut request).ok()? > 0 {}
    let target = request.strip_prefix("GET ")?.split(' ').next()?;
    let url = Url::parse("http://127.0.0.1").ok()?.join(target).ok()?;
    let value = |key: &str| url.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.into_owned());
    if url.path() != "/" || value("state").as_deref() != Some(state) {
        respond(stream, "404 Not Found", "This page isn't part of the sign-in.");
        return None;
    }
    if let Some(code) = value("code") {
        respond(stream, "200 OK", "All done. Close this tab and go back to FollowMe.");
        return Some(Ok(code));
    }
    respond(stream, "200 OK", "Nothing was connected. Go back to FollowMe to try again.");
    Some(match value("error").as_deref() {
        Some("access_denied") | None => invalid("The sign-in was cancelled on Google's page."),
        Some(error) => invalid(format!("Google refused the sign-in: {error}")),
    })
}

fn respond(mut stream: TcpStream, status: &str, text: &str) {
    let page = format!(
        "<!doctype html><html lang=en><meta charset=utf-8><title>FollowMe</title>\
         <body style=\"margin:0;height:100vh;display:grid;place-items:center;background:#0b0c0e;color:#f5f6f7;\
         font:600 20px 'Segoe UI',sans-serif\"><p>{text}</p>"
    );
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        page.len()
    );
    let _ = stream.write_all((head + &page).as_bytes());
}
