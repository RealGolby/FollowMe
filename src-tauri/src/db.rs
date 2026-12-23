use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use rusqlite::backup::Backup;
use rusqlite::{Connection, OpenFlags, params};

use crate::error::{AppError, Result, invalid};
use crate::models::BackupFile;

const MIGRATIONS: &[&str] = &[
    include_str!("../migrations/001_initial.sql"),
    include_str!("../migrations/002_youtube.sql"),
    include_str!("../migrations/003_links.sql"),
    include_str!("../migrations/004_script_text.sql"),
    include_str!("../migrations/005_files.sql"),
];
/// Marks a SQLite file as a FollowMe workspace, so a restore cannot load something else.
const APPLICATION_ID: i64 = 0x464D_4531;
const DAILY_BACKUPS_KEPT: usize = 14;

pub struct Db {
    conn: Mutex<Connection>,
    data_dir: PathBuf,
}

impl Db {
    pub fn open(data_dir: impl Into<PathBuf>) -> Result<Self> {
        let data_dir = data_dir.into();
        fs::create_dir_all(data_dir.join("backups"))?;
        let conn = Connection::open(data_dir.join("followme.sqlite"))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(Duration::from_secs(5))?;
        check_integrity(&conn)?;
        let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        let db = Self { conn: Mutex::new(conn), data_dir };
        if (1..MIGRATIONS.len() as i64).contains(&version) {
            db.backup("before-update")?;
        }
        migrate(&mut *db.conn()?)?;
        Ok(db)
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn conn(&self) -> Result<MutexGuard<'_, Connection>> {
        self.conn.lock().map_err(|_| AppError::LockPoisoned)
    }

    pub fn tx<T>(&self, work: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        let result = work(&tx)?;
        tx.commit()?;
        Ok(result)
    }

    fn backups_dir(&self) -> PathBuf {
        self.data_dir.join("backups")
    }

    /// Keeps one automatic copy per day and drops the oldest ones. Manual copies are never removed.
    pub fn daily_backup(&self) -> Result<()> {
        let name = format!("daily-{}.sqlite", chrono::Local::now().format("%Y-%m-%d"));
        if !self.backups_dir().join(&name).exists() {
            self.copy_to(&name)?;
        }
        let daily = self.backups()?.into_iter().filter(|b| b.name.starts_with("daily-"));
        for old in daily.skip(DAILY_BACKUPS_KEPT) {
            fs::remove_file(self.backups_dir().join(old.name))?;
        }
        Ok(())
    }

    pub fn backup(&self, kind: &str) -> Result<String> {
        let name = format!("{kind}-{}.sqlite", chrono::Local::now().format("%Y-%m-%d-%H%M%S%3f"));
        self.copy_to(&name)?;
        Ok(name)
    }

    fn copy_to(&self, name: &str) -> Result<()> {
        let target = self.backups_dir().join(name);
        let partial = target.with_extension("partial");
        let _ = fs::remove_file(&partial);
        {
            let conn = self.conn()?;
            let mut copy = Connection::open(&partial)?;
            Backup::new(&conn, &mut copy)?.run_to_completion(256, Duration::ZERO, None)?;
            // A single self-contained file, without -wal and -shm companions.
            copy.pragma_update(None, "journal_mode", "DELETE")?;
        }
        fs::rename(partial, target)?;
        Ok(())
    }

    /// Newest first.
    pub fn backups(&self) -> Result<Vec<BackupFile>> {
        let mut files = Vec::new();
        for entry in fs::read_dir(self.backups_dir())? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.ends_with(".sqlite") {
                continue;
            }
            let meta = entry.metadata()?;
            let created: chrono::DateTime<chrono::Local> = meta.modified()?.into();
            files.push(BackupFile {
                name,
                created_at: created.format("%Y-%m-%dT%H:%M:%S").to_string(),
                size: meta.len(),
            });
        }
        files.sort_by(|a, b| (&b.created_at, &b.name).cmp(&(&a.created_at, &a.name)));
        Ok(files)
    }

    /// Saves the current state first, then replaces it with the chosen copy.
    pub fn restore(&self, name: &str) -> Result<()> {
        if name.contains(['/', '\\', ':']) || !name.ends_with(".sqlite") {
            return invalid("That is not a FollowMe backup.");
        }
        let path = self.backups_dir().join(name);
        if !path.is_file() {
            return invalid("That backup no longer exists.");
        }
        let source = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let id: i64 = source.pragma_query_value(None, "application_id", |r| r.get(0))?;
        let version: i64 = source.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if id != APPLICATION_ID {
            return invalid("That is not a FollowMe backup.");
        }
        if version > MIGRATIONS.len() as i64 {
            return invalid("That backup was made by a newer version of FollowMe.");
        }
        check_integrity(&source)?;
        self.backup("before-restore")?;
        let mut conn = self.conn()?;
        Backup::new(&source, &mut conn)?.run_to_completion(256, Duration::ZERO, None)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        migrate(&mut conn)
    }
}

fn check_integrity(conn: &Connection) -> Result<()> {
    let status: String = conn.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    if status == "ok" { Ok(()) } else { Err(AppError::Integrity(status)) }
}

fn migrate(conn: &mut Connection) -> Result<()> {
    let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if version > MIGRATIONS.len() as i64 {
        return invalid("This workspace was saved by a newer version of FollowMe.");
    }
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(version as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        if index == 0 {
            seed(&tx)?;
            tx.pragma_update(None, "application_id", APPLICATION_ID)?;
        }
        tx.pragma_update(None, "user_version", index as i64 + 1)?;
        tx.commit()?;
    }
    Ok(())
}

fn seed(conn: &Connection) -> Result<()> {
    let id = || uuid::Uuid::new_v4().to_string();
    let projects = [("MineHub", "#35c27a"), ("English Minecraft", "#3f9bff"), ("Attheria", "#9b7bff")];
    for (position, (name, color)) in projects.iter().enumerate() {
        conn.execute(
            "INSERT INTO projects (id, name, color, position) VALUES (?1, ?2, ?3, ?4)",
            params![id(), name, color, position as i64],
        )?;
    }
    let channels = [
        ("youtube", "Main channel", "Main Google", "cs"),
        ("youtube", "English channel", "Main Google", "en"),
        ("youtube", "Attheria", "Attheria Google", ""),
        ("tiktok", "TikTok", "", ""),
        ("instagram", "Instagram", "", ""),
    ];
    for (position, (platform, name, login, language)) in channels.iter().enumerate() {
        conn.execute(
            "INSERT INTO channels (id, platform, name, login, language, position) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![id(), platform, name, login, language, position as i64],
        )?;
    }
    Ok(())
}
