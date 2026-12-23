use std::collections::{HashMap, HashSet};
use std::fs::{self, Metadata};
use std::path::{Path, PathBuf};

use rusqlite::params;
use serde::{Deserialize, Serialize};

use crate::db::Db;
use crate::error::{Result, invalid};
use crate::store::list;

/// Anything else in a folder is ignored, so the app never opens, renames or deletes it.
const VIDEO_TYPES: &[&str] = &["mp4", "mov", "m4v", "mkv", "webm", "avi"];

#[derive(Debug, Serialize)]
pub struct Folder {
    pub path: String,
    /// False while its drive is unplugged, for example.
    pub found: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoFile {
    pub path: String,
    pub size: i64,
    /// Local time, like every other date in the workspace.
    pub modified: String,
    pub video_id: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Library {
    pub folders: Vec<Folder>,
    /// Newest first.
    pub files: Vec<VideoFile>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileLink {
    pub path: String,
    /// None takes the file off its video.
    pub video_id: Option<String>,
}

fn is_video(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| VIDEO_TYPES.contains(&e.to_lowercase().as_str()))
}

fn facts(meta: &Metadata) -> Result<(i64, String)> {
    let modified = chrono::DateTime::<chrono::Local>::from(meta.modified()?);
    Ok((meta.len() as i64, modified.format("%Y-%m-%dT%H:%M:%S").to_string()))
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Folders that can't be read are skipped, and links to other places are not followed.
fn scan(folder: &Path, seen: &mut HashSet<String>, files: &mut Vec<VideoFile>) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let (path, Ok(kind)) = (entry.path(), entry.file_type()) else { continue };
        if kind.is_dir() {
            scan(&path, seen, files);
        } else if kind.is_file() && is_video(&path) && seen.insert(text(&path).to_lowercase()) {
            let Some((size, modified)) = entry.metadata().ok().and_then(|m| facts(&m).ok()) else { continue };
            files.push(VideoFile { path: text(&path), size, modified, video_id: None });
        }
    }
}

impl Db {
    pub fn library(&self) -> Result<Library> {
        let paths = list(&*self.conn()?, "SELECT path FROM folders ORDER BY path", |r| r.get::<_, String>(0))?;
        let (mut seen, mut files) = (HashSet::new(), Vec::new());
        for path in &paths {
            scan(Path::new(path), &mut seen, &mut files);
        }
        files.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| a.path.cmp(&b.path)));

        self.tx(|conn| {
            let links = list(conn, "SELECT path, video_id, size, modified FROM files", |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?))
            })?;
            let by_path: HashMap<_, _> = links.iter().map(|link| (link.0.to_lowercase(), link)).collect();
            for file in &mut files {
                let Some((path, video, size, modified)) = by_path.get(&file.path.to_lowercase()) else { continue };
                file.video_id = Some(video.clone());
                // Exported again under the same name.
                if file.size != *size || file.modified != *modified {
                    conn.execute("UPDATE files SET size = ?2, modified = ?3 WHERE path = ?1", params![path, file.size, file.modified])?;
                }
            }
            for (old, video, size, modified) in links.iter().filter(|(path, ..)| !Path::new(path).exists()) {
                let mut same = files.iter_mut().filter(|f| f.video_id.is_none() && f.size == *size && f.modified == *modified);
                let (Some(file), None) = (same.next(), same.next()) else { continue };
                conn.execute("UPDATE files SET path = ?2 WHERE path = ?1", [old, &file.path])?;
                file.video_id = Some(video.clone());
            }
            Ok(())
        })?;
        let folders = paths.into_iter().map(|path| Folder { found: Path::new(&path).is_dir(), path }).collect();
        Ok(Library { folders, files })
    }

    pub fn add_folder(&self, path: &str) -> Result<()> {
        let folder = Path::new(path);
        if !folder.is_absolute() || !folder.is_dir() {
            return invalid("That folder no longer exists.");
        }
        if folder.parent().is_none() {
            return invalid("Choose a folder, not a whole drive.");
        }
        self.conn()?.execute("INSERT OR IGNORE INTO folders (path) VALUES (?1)", [path])?;
        Ok(())
    }

    /// The files stay where they are, and so does what they are linked to.
    pub fn remove_folder(&self, path: &str) -> Result<()> {
        self.conn()?.execute("DELETE FROM folders WHERE path = ?1", [path])?;
        Ok(())
    }

    /// A video inside one of the folders. Everything that touches a file goes through here.
    pub fn library_file(&self, path: &str) -> Result<PathBuf> {
        let Ok(real) = fs::canonicalize(path) else {
            return invalid("That file is no longer there.");
        };
        let folders = list(&*self.conn()?, "SELECT path FROM folders", |r| r.get::<_, String>(0))?;
        let inside = folders.iter().filter_map(|f| fs::canonicalize(f).ok()).any(|f| real.starts_with(f));
        if !inside || !real.is_file() || !is_video(&real) {
            return invalid("That isn't a video in one of your folders.");
        }
        Ok(PathBuf::from(path))
    }

    pub fn link_files(&self, links: &[FileLink]) -> Result<()> {
        let mut checked = Vec::new();
        for link in links {
            checked.push((facts(&fs::metadata(self.library_file(&link.path)?)?)?, link));
        }
        self.tx(|conn| {
            for ((size, modified), link) in checked {
                conn.execute("DELETE FROM files WHERE path = ?1", [&link.path])?;
                if let Some(video) = &link.video_id {
                    conn.execute(
                        "INSERT INTO files (path, video_id, size, modified) VALUES (?1, ?2, ?3, ?4)",
                        params![link.path, video, size, modified],
                    )?;
                }
            }
            Ok(())
        })
    }

    /// Changes the name, never the type or the folder.
    pub fn rename_file(&self, path: &str, name: &str) -> Result<()> {
        let old = self.library_file(path)?;
        let name = name.trim();
        if name.is_empty() || name.ends_with('.') || name.contains(|c: char| c.is_control() || r#"<>:"/\|?*"#.contains(c)) {
            return invalid(r#"A file name can't be empty, end with a dot or contain < > : " / \ | ? *"#);
        }
        let mut file_name = std::ffi::OsString::from(name);
        if let Some(kind) = old.extension() {
            file_name.push(".");
            file_name.push(kind);
        }
        let new = old.with_file_name(file_name);
        let only_case = text(&new).to_lowercase() == text(&old).to_lowercase();
        if new.exists() && !only_case {
            return invalid("There is already a file with that name.");
        }
        fs::rename(&old, &new)?;
        self.conn()?.execute("UPDATE OR REPLACE files SET path = ?2 WHERE path = ?1", [path, &text(&new)])?;
        Ok(())
    }

    /// The link stays, so the file finds its video again when it's restored.
    pub fn trash_file(&self, path: &str) -> Result<()> {
        let file = self.library_file(path)?;
        match trash::delete(file) {
            Ok(()) => Ok(()),
            Err(error) => invalid(format!("Windows couldn't move it to the Recycle Bin: {error}")),
        }
    }
}
