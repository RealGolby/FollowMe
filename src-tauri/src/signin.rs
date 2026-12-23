//! Signing in through the user's browser, which comes back to a one-time address on this PC.
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use url::Url;

use crate::error::{AppError, Result, invalid};
use crate::platform::Account;

const TIME: Duration = Duration::from_secs(300);

/// Signed in, but not connected until the user has confirmed that it is the right account.
pub struct Pending {
    pub channel_id: String,
    pub refresh_token: String,
    pub account: Account,
}

pub struct Tokens {
    pub access: String,
    pub refresh: Option<String>,
}

/// What proves to the platform that this app started the sign-in.
pub struct Request {
    pub redirect: String,
    pub state: String,
    pub verifier: String,
}

pub struct Answer {
    pub code: String,
    pub request: Request,
}

pub struct BrowserSignIn {
    name: &'static str,
    /// Where the platform sends the browser. It has to be the address registered there.
    path: &'static str,
    /// A test run opens the link itself.
    test: bool,
    /// Counts sign-ins. A newer one, or a cancel, ends the one before it.
    attempt: AtomicU64,
    pending: Mutex<Option<Pending>>,
}

impl BrowserSignIn {
    pub fn new(name: &'static str, path: &'static str, test: bool) -> Self {
        Self { name, path, test, attempt: AtomicU64::new(0), pending: Mutex::new(None) }
    }

    pub fn cancel(&self) {
        self.attempt.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut pending) = self.pending.lock() {
            *pending = None;
        }
    }

    pub fn remember(&self, pending: Pending) -> Result<()> {
        *self.pending.lock().map_err(|_| AppError::LockPoisoned)? = Some(pending);
        Ok(())
    }

    pub fn confirmed(&self, channel_id: &str) -> Result<Pending> {
        let pending = self.pending.lock().map_err(|_| AppError::LockPoisoned)?.take();
        match pending.filter(|p| p.channel_id == channel_id) {
            Some(pending) => Ok(pending),
            None => invalid(format!("Sign in with {} again.", self.name)),
        }
    }

    /// Opens the platform's page in the browser and waits until the user is done there.
    pub fn ask(&self, link: impl FnOnce(&Request) -> Result<Url>, show_link: impl FnOnce(&str)) -> Result<Answer> {
        self.cancel();
        let attempt = self.attempt.load(Ordering::SeqCst);
        let listener = TcpListener::bind("127.0.0.1:0")?;
        // A lone "/" is left out, because Google compares the address letter by letter.
        let path = if self.path == "/" { "" } else { self.path };
        let random = || uuid::Uuid::new_v4().simple().to_string();
        let request = Request {
            redirect: format!("http://127.0.0.1:{}{path}", listener.local_addr()?.port()),
            state: random(),
            verifier: random() + &random(),
        };
        let link = link(&request)?;
        show_link(link.as_str());
        if !self.test {
            open::that_detached(link.as_str())?;
        }
        Ok(Answer { code: self.wait_for_code(&listener, &request.state, attempt)?, request })
    }

    fn wait_for_code(&self, listener: &TcpListener, state: &str, attempt: u64) -> Result<String> {
        listener.set_nonblocking(true)?;
        let deadline = Instant::now() + TIME;
        loop {
            if self.attempt.load(Ordering::SeqCst) != attempt {
                return invalid("The sign-in was cancelled.");
            }
            if Instant::now() > deadline {
                return invalid("The sign-in took longer than five minutes. Try again.");
            }
            match listener.accept() {
                Ok((stream, _)) => {
                    if let Some(answer) = self.read_answer(stream, state) {
                        return answer;
                    }
                }
                Err(error) if error.kind() == ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(100)),
                Err(error) => return Err(error.into()),
            }
        }
    }

    /// None for requests that aren't the platform's answer, such as the browser asking for an icon.
    fn read_answer(&self, stream: TcpStream, state: &str) -> Option<Result<String>> {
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
        if url.path() != self.path || value("state").as_deref() != Some(state) {
            respond(stream, "404 Not Found", "This page isn't part of the sign-in.");
            return None;
        }
        if let Some(code) = value("code") {
            respond(stream, "200 OK", "All done. Close this tab and go back to FollowMe.");
            return Some(Ok(code));
        }
        respond(stream, "200 OK", "Nothing was connected. Go back to FollowMe to try again.");
        Some(match value("error").as_deref() {
            Some("access_denied") | None => invalid(format!("The sign-in was cancelled on {}'s page.", self.name)),
            Some(error) => invalid(format!("{} refused the sign-in: {error}", self.name)),
        })
    }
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
