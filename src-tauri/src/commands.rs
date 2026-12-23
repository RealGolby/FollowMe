// Commands run off the main thread, so the window never waits for the disk or a dialog.
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use tauri::ipc::Channel as Pipe;
use tauri::{AppHandle, Manager, State};

use crate::db::Db;
use crate::error::{AppError, Result, invalid};
use crate::files::{FileLink, Library};
use crate::google::Google;
use crate::instagram::Instagram;
use crate::models::*;
use crate::platform::Account;
use crate::signin::{BrowserSignIn, Pending, Tokens};
use crate::store::web_link;
use crate::sync::SyncResult;
use crate::tiktok::TikTok;
use crate::youtube;

type Database<'a> = State<'a, Db>;

#[tauri::command(async)]
pub fn load_workspace(db: Database) -> Result<Workspace> {
    db.load()
}

#[tauri::command(async)]
pub fn save_project(db: Database, project: Project) -> Result<()> {
    db.save_project(&project)
}

#[tauri::command(async)]
pub fn delete_project(db: Database, id: String) -> Result<()> {
    db.delete_project(&id)
}

#[tauri::command(async)]
pub fn save_channel(db: Database, channel: Channel) -> Result<()> {
    db.save_channel(&channel)
}

#[tauri::command(async)]
pub fn delete_channel(db: Database, google: State<Google>, instagram: State<Instagram>, id: String) -> Result<()> {
    db.delete_channel(&id)?;
    google.delete_token(&id)?;
    instagram.delete_token(&id)
}

#[tauri::command(async)]
pub fn save_video(db: Database, video: Video) -> Result<()> {
    db.save_video(&video)
}

#[tauri::command(async)]
pub fn move_video(db: Database, id: String, stage: String, before: Option<String>) -> Result<()> {
    db.move_video(&id, &stage, before.as_deref())
}

#[tauri::command(async)]
pub fn delete_video(db: Database, id: String) -> Result<()> {
    db.delete_video(&id)
}

#[tauri::command(async)]
pub fn save_script(db: Database, script: Script) -> Result<()> {
    db.save_script(&script)
}

#[tauri::command(async)]
pub fn delete_script(db: Database, id: String) -> Result<()> {
    db.delete_script(&id)
}

#[tauri::command(async)]
pub fn save_todo(db: Database, todo: Todo) -> Result<()> {
    db.save_todo(&todo)
}

#[tauri::command(async)]
pub fn delete_todo(db: Database, id: String) -> Result<()> {
    db.delete_todo(&id)
}

#[tauri::command(async)]
pub fn save_post(db: Database, post: Post) -> Result<()> {
    db.save_post(&post)
}

#[tauri::command(async)]
pub fn delete_post(db: Database, id: String) -> Result<()> {
    db.delete_post(&id)
}

#[tauri::command(async)]
pub fn save_numbers(db: Database, posts: Vec<PostNumbers>, channels: Vec<ChannelNumbers>) -> Result<()> {
    db.save_numbers(&posts, &channels)
}

#[tauri::command(async)]
pub fn delete_post_numbers(db: Database, post_id: String, day: String) -> Result<()> {
    db.delete_post_numbers(&post_id, &day)
}

#[tauri::command(async)]
pub fn backups_list(db: Database) -> Result<Vec<BackupFile>> {
    db.backups()
}

#[tauri::command(async)]
pub fn backup_create(db: Database) -> Result<String> {
    db.backup("manual")
}

#[tauri::command(async)]
pub fn backup_restore(db: Database, name: String) -> Result<()> {
    db.restore(&name)
}

#[tauri::command(async)]
pub fn open_url(url: String) -> Result<()> {
    let url = web_link(&url)?;
    if url.is_empty() {
        return invalid("There is no link to open.");
    }
    Ok(open::that_detached(url)?)
}

/// Only opens folders, so a saved path can never start a program.
#[tauri::command(async)]
pub fn open_folder(path: String) -> Result<()> {
    if !Path::new(&path).is_dir() {
        return invalid("That folder no longer exists.");
    }
    Ok(open::that_detached(path)?)
}

#[tauri::command(async)]
pub fn open_data_folder(db: Database) -> Result<()> {
    Ok(open::that_detached(db.data_dir())?)
}

#[tauri::command(async)]
pub fn choose_folder(app: AppHandle, title: String, start: String) -> Option<String> {
    let mut dialog = rfd::FileDialog::new().set_title(title);
    if Path::new(&start).is_dir() {
        dialog = dialog.set_directory(start);
    } else if let Ok(videos) = app.path().video_dir() {
        dialog = dialog.set_directory(videos);
    }
    dialog.pick_folder().map(|path| path.to_string_lossy().into_owned())
}

/// Also lets the window play videos from these folders, and from nowhere else.
#[tauri::command(async)]
pub fn library(app: AppHandle, db: Database) -> Result<Library> {
    let library = db.library()?;
    for folder in &library.folders {
        if let Err(error) = app.asset_protocol_scope().allow_directory(&folder.path, true) {
            eprintln!("Videos in {} can't be shown: {error}", folder.path);
        }
    }
    Ok(library)
}

#[tauri::command(async)]
pub fn add_folder(db: Database, path: String) -> Result<()> {
    db.add_folder(&path)
}

#[tauri::command(async)]
pub fn remove_folder(db: Database, path: String) -> Result<()> {
    db.remove_folder(&path)
}

#[tauri::command(async)]
pub fn link_files(db: Database, links: Vec<FileLink>) -> Result<()> {
    db.link_files(&links)
}

#[tauri::command(async)]
pub fn rename_file(db: Database, path: String, name: String) -> Result<()> {
    db.rename_file(&path, &name)
}

#[tauri::command(async)]
pub fn trash_file(db: Database, path: String) -> Result<()> {
    db.trash_file(&path)
}

/// Opens it in the player Windows uses for videos.
#[tauri::command(async)]
pub fn play_file(db: Database, path: String) -> Result<()> {
    Ok(open::that_detached(db.library_file(&path)?)?)
}

#[tauri::command(async)]
pub fn show_file(db: Database, path: String) -> Result<()> {
    let file = db.library_file(&path)?;
    // Explorer wants the quotes inside the argument. A Windows path can't contain any itself.
    std::process::Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", file.display())).spawn()?;
    Ok(())
}

#[tauri::command(async)]
pub fn google_ready(google: State<Google>) -> Result<bool> {
    google.has_client()
}

#[tauri::command(async)]
pub fn google_save_client(google: State<Google>, id: String, secret: String) -> Result<()> {
    google.save_client(&id, &secret)
}

/// False when no file was picked.
#[tauri::command(async)]
pub fn google_import_client(google: State<Google>) -> Result<bool> {
    let dialog = rfd::FileDialog::new().set_title("Choose the client file from Google").add_filter("Client file", &["json"]);
    let Some(path) = dialog.pick_file() else { return Ok(false) };
    if std::fs::metadata(&path)?.len() > 100_000 {
        return invalid("That isn't the client file from Google. Its name starts with client_secret.");
    }
    google.import_client(&std::fs::read_to_string(path)?)?;
    Ok(true)
}

/// For work that waits on the network or the user, which must not hold up the other commands.
async fn in_background<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| AppError::Invalid(error.to_string()))?
}

/// Two syncs at once would import the same video twice.
#[derive(Default)]
pub struct Syncing(Mutex<()>);

impl Syncing {
    fn one_at_a_time(&self) -> Result<MutexGuard<'_, ()>> {
        self.0.lock().map_err(|_| AppError::LockPoisoned)
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedIn {
    /// What the user can pick from. Google and TikTok ask on their own page, so there it is always one.
    accounts: Vec<Account>,
    /// Already connected before, so there is nothing left to confirm.
    again: bool,
}

/// Keeps a finished sign-in: at once when the account was connected before, else until the user confirms it.
fn keep_sign_in(
    app: &AppHandle, browser: &BrowserSignIn, channel_id: String, tokens: Tokens, account: Account,
    save: impl FnOnce(&str, &str) -> Result<()>,
) -> Result<SignedIn> {
    let db = app.state::<Db>();
    let again = db.check_account(&channel_id, &account)?;
    let Some(refresh_token) = tokens.refresh else {
        return invalid("You weren't kept signed in. Try again.");
    };
    if again {
        // A sync that is still running could put its own older token back.
        let syncing = app.state::<Syncing>();
        let _guard = syncing.one_at_a_time()?;
        save(&channel_id, &refresh_token)?;
        db.signed_in_again(&channel_id)?;
    } else {
        browser.remember(Pending { channel_id, refresh_token, account: account.clone() })?;
    }
    Ok(SignedIn { accounts: vec![account], again })
}

/// Connects the account the user has just confirmed.
fn connect(
    db: &Db, browser: &BrowserSignIn, channel_id: &str, project_id: Option<&str>, save: impl FnOnce(&str, &str) -> Result<()>,
) -> Result<()> {
    let pending = browser.confirmed(channel_id)?;
    db.backup("before-import")?;
    save(channel_id, &pending.refresh_token)?;
    db.link_account(channel_id, &pending.account, project_id)
}

#[tauri::command]
pub async fn youtube_sign_in(app: AppHandle, channel_id: String, link: Pipe<String>) -> Result<SignedIn> {
    in_background(move || {
        let google = app.state::<Google>();
        let tokens = google.sign_in(|url| {
            let _ = link.send(url.to_string());
        })?;
        let account = youtube::channel(&google, &tokens.access)?.account;
        keep_sign_in(&app, &google.browser, channel_id, tokens, account, |id, token| google.save_token(id, token))
    })
    .await
}

#[tauri::command(async)]
pub fn youtube_cancel(google: State<Google>) {
    google.browser.cancel();
}

#[tauri::command(async)]
pub fn youtube_connect(db: Database, google: State<Google>, channel_id: String, project_id: Option<String>) -> Result<()> {
    connect(&db, &google.browser, &channel_id, project_id.as_deref(), |id, token| google.save_token(id, token))
}

#[tauri::command(async)]
pub fn tiktok_ready(tiktok: State<TikTok>) -> Result<bool> {
    tiktok.has_client()
}

#[tauri::command(async)]
pub fn tiktok_save_client(tiktok: State<TikTok>, key: String, secret: String) -> Result<()> {
    tiktok.save_client(&key, &secret)
}

#[tauri::command]
pub async fn tiktok_sign_in(app: AppHandle, channel_id: String, link: Pipe<String>) -> Result<SignedIn> {
    in_background(move || {
        let tiktok = app.state::<TikTok>();
        let tokens = tiktok.sign_in(|url| {
            let _ = link.send(url.to_string());
        })?;
        let account = tiktok.account(&tokens.access)?;
        keep_sign_in(&app, &tiktok.browser, channel_id, tokens, account, |id, token| tiktok.save_token(id, token))
    })
    .await
}

#[tauri::command(async)]
pub fn tiktok_cancel(tiktok: State<TikTok>) {
    tiktok.browser.cancel();
}

#[tauri::command(async)]
pub fn tiktok_connect(db: Database, tiktok: State<TikTok>, channel_id: String, project_id: Option<String>) -> Result<()> {
    connect(&db, &tiktok.browser, &channel_id, project_id.as_deref(), |id, token| tiktok.save_token(id, token))
}

/// Reads which accounts a token from Meta opens. The user picks one of them next.
#[tauri::command]
pub async fn instagram_sign_in(app: AppHandle, channel_id: String, token: String) -> Result<SignedIn> {
    in_background(move || {
        let (db, instagram) = (app.state::<Db>(), app.state::<Instagram>());
        let accounts = instagram.accounts(token.trim())?;
        let connected = db.linked(&channel_id).ok().map(|l| l.account_id);
        let again = accounts.iter().find(|a| connected.as_deref() == Some(&a.id));
        if let Some(account) = again {
            db.check_account(&channel_id, account)?;
            instagram.save_token(&channel_id, token.trim())?;
            db.signed_in_again(&channel_id)?;
        } else if let (Some(_), Some(other)) = (&connected, accounts.first()) {
            // Says which account it should have been.
            db.check_account(&channel_id, other)?;
        } else {
            instagram.remember(&channel_id, token.trim(), &accounts)?;
        }
        Ok(SignedIn { again: again.is_some(), accounts })
    })
    .await
}

#[tauri::command(async)]
pub fn instagram_cancel(instagram: State<Instagram>) {
    instagram.forget();
}

#[tauri::command(async)]
pub fn instagram_connect(
    db: Database, instagram: State<Instagram>, channel_id: String, account_id: String, project_id: Option<String>,
) -> Result<()> {
    let (token, account) = instagram.remembered(&channel_id, &account_id)?;
    db.check_account(&channel_id, &account)?;
    db.backup("before-import")?;
    instagram.save_token(&channel_id, &token)?;
    db.link_account(&channel_id, &account, project_id.as_deref())?;
    instagram.forget();
    Ok(())
}

#[tauri::command]
pub async fn sync_channel(app: AppHandle, channel_id: String) -> Result<SyncResult> {
    in_background(move || {
        let (db, syncing) = (app.state::<Db>(), app.state::<Syncing>());
        let _guard = syncing.one_at_a_time()?;
        let link = db.linked(&channel_id)?;
        let fetched = match link.platform.as_str() {
            "instagram" => app.state::<Instagram>().fetch(&channel_id, &link),
            "tiktok" => {
                let tiktok = app.state::<TikTok>();
                tiktok.access(&channel_id).and_then(|access| tiktok.fetch(&access))
            }
            _ => {
                let google = app.state::<Google>();
                google.access(&channel_id).and_then(|access| youtube::fetch(&google, &access, &link.known, link.first))
            }
        };
        let synced = fetched.and_then(|fetched| db.apply(&channel_id, &fetched));
        if let Err(error) = &synced {
            db.sync_failed(&channel_id, error)?;
        }
        synced
    })
    .await
}

#[tauri::command(async)]
pub fn set_link_project(db: Database, channel_id: String, project_id: Option<String>) -> Result<()> {
    db.set_link_project(&channel_id, project_id.as_deref())
}

#[tauri::command]
pub async fn disconnect_channel(app: AppHandle, channel_id: String) -> Result<()> {
    in_background(move || {
        let (db, syncing) = (app.state::<Db>(), app.state::<Syncing>());
        let _guard = syncing.one_at_a_time()?;
        match db.linked(&channel_id)?.platform.as_str() {
            "instagram" => app.state::<Instagram>().delete_token(&channel_id)?,
            "tiktok" => app.state::<TikTok>().revoke(&channel_id)?,
            _ => app.state::<Google>().revoke(&channel_id)?,
        }
        db.unlink_account(&channel_id)
    })
    .await
}
