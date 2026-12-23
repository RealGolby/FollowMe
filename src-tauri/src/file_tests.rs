use std::fs;
use std::path::PathBuf;

use crate::files::FileLink;
use crate::tests::{Fixture, video};

/// A folder with videos in it, removed afterwards.
struct Folder(PathBuf);

impl Folder {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("followme-files-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(path.join("Old")).unwrap();
        for (name, content) in [("Shorts1.mp4", "one"), ("Shorts2.MOV", "three"), ("notes.txt", "x"), ("run.exe", "x"), ("Old/News.mp4", "seven77")] {
            fs::write(path.join(name), content).unwrap();
        }
        Self(path)
    }

    fn file(&self, name: &str) -> String {
        self.0.join(name).to_string_lossy().into_owned()
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn setup() -> (Fixture, Folder) {
    let (db, folder) = (Fixture::new(), Folder::new());
    db.save_video(&video("a")).unwrap();
    db.save_video(&video("b")).unwrap();
    db.add_folder(&folder.file("")).unwrap();
    (db, folder)
}

fn link(path: String, video: Option<&str>) -> FileLink {
    FileLink { path, video_id: video.map(Into::into) }
}

/// File names with the video each belongs to, in order of name.
fn files(db: &Fixture) -> Vec<(String, Option<String>)> {
    let name = |path: &str| PathBuf::from(path).file_name().unwrap().to_string_lossy().into_owned();
    let mut files: Vec<_> = db.library().unwrap().files.into_iter().map(|f| (name(&f.path), f.video_id)).collect();
    files.sort();
    files
}

fn one(name: &str, video: Option<&str>) -> (String, Option<String>) {
    (name.into(), video.map(Into::into))
}

#[test]
fn only_videos_are_listed_and_a_video_can_have_several() {
    let (db, folder) = setup();
    db.add_folder(&folder.file("Old")).unwrap();
    assert_eq!(files(&db), [one("News.mp4", None), one("Shorts1.mp4", None), one("Shorts2.MOV", None)]);
    db.link_files(&[link(folder.file("Shorts1.mp4"), Some("a")), link(folder.file("Shorts2.MOV"), Some("a"))]).unwrap();
    db.link_files(&[link(folder.file("Shorts2.MOV"), Some("b")), link(folder.file("Shorts1.mp4"), None)]).unwrap();
    assert_eq!(files(&db), [one("News.mp4", None), one("Shorts1.mp4", None), one("Shorts2.MOV", Some("b"))]);
    // Deleting the video in the app never touches the file.
    db.delete_video("b").unwrap();
    assert_eq!(files(&db)[2], one("Shorts2.MOV", None));
    db.remove_folder(&folder.file("")).unwrap();
    assert_eq!(files(&db), [one("News.mp4", None)]);
}

#[test]
fn a_file_moved_or_renamed_elsewhere_keeps_its_video() {
    let (db, folder) = setup();
    db.link_files(&[link(folder.file("Shorts1.mp4"), Some("a"))]).unwrap();
    // A copy doesn't take over the link while the first file is still there.
    fs::copy(folder.file("Shorts1.mp4"), folder.file("Copy.mp4")).unwrap();
    assert_eq!(files(&db)[0], one("Copy.mp4", None));
    fs::remove_file(folder.file("Copy.mp4")).unwrap();
    // Exported again under the same name, then moved.
    fs::write(folder.file("Shorts1.mp4"), "a better one").unwrap();
    assert_eq!(files(&db)[1], one("Shorts1.mp4", Some("a")));
    fs::rename(folder.file("Shorts1.mp4"), folder.file("Old/Castle.mp4")).unwrap();
    assert_eq!(files(&db)[0], one("Castle.mp4", Some("a")));
}

#[test]
fn renaming_keeps_the_type_and_never_overwrites() {
    let (db, folder) = setup();
    db.link_files(&[link(folder.file("Shorts1.mp4"), Some("a"))]).unwrap();
    for name in ["", " ", "a/b", "..\\out", "what?", "dot."] {
        assert!(db.rename_file(&folder.file("Shorts1.mp4"), name).is_err(), "{name}");
    }
    db.rename_file(&folder.file("Shorts2.MOV"), "Hrad v1.2").unwrap();
    fs::write(folder.file("Taken.mp4"), "keep me").unwrap();
    assert!(db.rename_file(&folder.file("Shorts1.mp4"), "taken").is_err());
    assert_eq!(fs::read_to_string(folder.file("Taken.mp4")).unwrap(), "keep me");
    db.rename_file(&folder.file("Shorts1.mp4"), "shorts1").unwrap();
    db.rename_file(&folder.file("shorts1.mp4"), "Archeolog 🏺").unwrap();
    assert_eq!(files(&db)[..2], [one("Archeolog 🏺.mp4", Some("a")), one("Hrad v1.2.MOV", None)]);
}

#[test]
fn nothing_outside_the_folders_can_be_touched() {
    let (db, folder) = setup();
    let other = Folder::new();
    for path in [other.file("Shorts1.mp4"), folder.file("notes.txt"), folder.file("run.exe"), folder.file("Old"), folder.file("gone.mp4")] {
        assert!(db.library_file(&path).is_err(), "{path}");
        assert!(db.trash_file(&path).is_err() && db.rename_file(&path, "x").is_err(), "{path}");
        assert!(db.link_files(&[link(path, Some("a"))]).is_err());
    }
    let sneaky = format!("{}\\..\\{}\\Shorts1.mp4", folder.file("").trim_end_matches('\\'), other.0.file_name().unwrap().to_string_lossy());
    assert!(db.trash_file(&sneaky).is_err() && other.0.join("Shorts1.mp4").exists());
    assert!(db.add_folder("C:\\").is_err() && db.add_folder(&folder.file("gone")).is_err());
}
