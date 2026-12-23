// Commands run off the main thread, so the window never waits for the disk or a dialog.
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use tauri::ipc::Channel as Pipe;
use tauri::{AppHandle, Manager, State};

use crate::db::Db;
use crate::error::{AppError, Result, invalid};
use crate::google::{Google, Pending};
use crate::instagram::Instagram;
use crate::models::*;
use crate::platform::Account;
use crate::store::web_link;
use crate::sync::SyncResult;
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
pub fn choose_folder(start: String) -> Option<String> {
    let mut dialog = rfd::FileDialog::new().set_title("Choose the folder with this video's files");
    if Path::new(&start).is_dir() {
        dialog = dialog.set_directory(start);
    }
    dialog.pick_folder().map(|path| path.to_string_lossy().into_owned())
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
    /// What the user can pick from. Google asks on its own page, so there it is always one.
    accounts: Vec<Account>,
    /// Already connected before, so there is nothing left to confirm.
    again: bool,
}

#[tauri::command]
pub async fn youtube_sign_in(app: AppHandle, channel_id: String, link: Pipe<String>) -> Result<SignedIn> {
    in_background(move || {
        let (db, google) = (app.state::<Db>(), app.state::<Google>());
        let tokens = google.sign_in(|url| {
            let _ = link.send(url.to_string());
        })?;
        let account = youtube::channel(&google, &tokens.access)?.account;
        let again = db.check_account(&channel_id, &account)?;
        let Some(refresh_token) = tokens.refresh else {
            return invalid("Google didn't keep you signed in. Try again.");
        };
        if again {
            google.save_token(&channel_id, &refresh_token)?;
            db.signed_in_again(&channel_id)?;
        } else {
            let mut pending = google.pending.lock().map_err(|_| AppError::LockPoisoned)?;
            *pending = Some(Pending { channel_id, refresh_token, account: account.clone() });
        }
        Ok(SignedIn { accounts: vec![account], again })
    })
    .await
}

#[tauri::command(async)]
pub fn youtube_cancel(google: State<Google>) {
    google.cancel();
}

/// Connects the channel the user has just confirmed.
#[tauri::command(async)]
pub fn youtube_connect(db: Database, google: State<Google>, channel_id: String, project_id: Option<String>) -> Result<()> {
    let pending = google.pending.lock().map_err(|_| AppError::LockPoisoned)?.take();
    let Some(pending) = pending.filter(|p| p.channel_id == channel_id) else {
        return invalid("Sign in with Google again.");
    };
    db.backup("before-import")?;
    google.save_token(&channel_id, &pending.refresh_token)?;
    db.link_account(&channel_id, &pending.account, project_id.as_deref())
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
        let fetched = if link.platform == "instagram" {
            app.state::<Instagram>().fetch(&channel_id, &link)
        } else {
            let google = app.state::<Google>();
            google.access(&channel_id).and_then(|access| youtube::fetch(&google, &access, &link.known, link.first))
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
        if db.linked(&channel_id)?.platform == "instagram" {
            app.state::<Instagram>().delete_token(&channel_id)?;
        } else {
            app.state::<Google>().revoke(&channel_id)?;
        }
        db.unlink_account(&channel_id)
    })
    .await
}
