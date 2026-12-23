use std::fs;
use std::ops::Deref;
use std::path::PathBuf;

use crate::db::Db;
use crate::models::*;

pub struct Fixture {
    path: PathBuf,
    db: Option<Db>,
}

impl Fixture {
    pub fn new() -> Self {
        let path = std::env::temp_dir().join(format!("followme-test-{}", uuid::Uuid::new_v4()));
        Self { db: Some(Db::open(&path).unwrap()), path }
    }

    fn reopen(&mut self) {
        self.db.take();
        self.db = Some(Db::open(&self.path).unwrap());
    }
}

impl Deref for Fixture {
    type Target = Db;
    fn deref(&self) -> &Db {
        self.db.as_ref().unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.db.take();
        let _ = fs::remove_dir_all(&self.path);
    }
}

pub fn video(id: &str) -> Video {
    Video {
        id: id.into(),
        title: format!("Video {id}"),
        project_id: None,
        format: "short".into(),
        stage: "idea".into(),
        notes: String::new(),
        folder: String::new(),
        target_date: None,
        archived: false,
        position: 0,
        created_at: String::new(),
        updated_at: String::new(),
    }
}

pub fn post(id: &str, video: &str, channel: &str, status: &str) -> Post {
    Post {
        id: id.into(),
        video_id: video.into(),
        channel_id: channel.into(),
        status: status.into(),
        publish_at: Some("2026-12-24T18:00".into()),
        title: String::new(),
        caption: String::new(),
        url: String::new(),
        created_at: String::new(),
        external_id: String::new(),
        missing: false,
    }
}

pub fn script(id: &str, language: &str, lines: &[&str]) -> Script {
    Script {
        id: id.into(),
        video_id: "a".into(),
        language: language.into(),
        updated_at: String::new(),
        text: String::new(),
        scenes: lines
            .iter()
            .enumerate()
            .map(|(i, line)| Scene {
                id: format!("{id}-{i}"),
                spoken: line.to_string(),
                visual: String::new(),
                on_screen: String::new(),
            })
            .collect(),
    }
}

fn order(db: &Db, stage: &str) -> Vec<String> {
    db.load().unwrap().videos.into_iter().filter(|v| v.stage == stage).map(|v| v.id).collect()
}

#[test]
fn a_new_workspace_has_three_youtube_channels_on_two_logins() {
    let mut db = Fixture::new();
    let workspace = db.load().unwrap();
    let youtube: Vec<_> = workspace.channels.iter().filter(|c| c.platform == "youtube").collect();
    assert_eq!(youtube.len(), 3);
    assert_eq!(youtube[0].login, youtube[1].login);
    assert_ne!(youtube[1].login, youtube[2].login);
    assert_eq!((youtube[0].language.as_str(), youtube[1].language.as_str()), ("cs", "en"));
    assert_eq!(workspace.projects.len(), 3);
    db.reopen();
    assert_eq!(db.load().unwrap().channels, workspace.channels);
}

#[test]
fn moving_a_video_keeps_the_chosen_order() {
    let db = Fixture::new();
    for id in ["a", "b", "c"] {
        db.save_video(&video(id)).unwrap();
    }
    assert_eq!(order(&db, "idea"), ["c", "b", "a"]);
    db.move_video("a", "idea", Some("b")).unwrap();
    assert_eq!(order(&db, "idea"), ["c", "a", "b"]);
    db.move_video("c", "script", None).unwrap();
    db.move_video("b", "script", Some("c")).unwrap();
    assert_eq!(order(&db, "script"), ["b", "c"]);
    assert_eq!(order(&db, "idea"), ["a"]);
    assert!(db.move_video("missing", "idea", None).is_err());
    assert!(db.move_video("a", "nowhere", None).is_err());
}

#[test]
fn editing_a_video_keeps_its_place_and_creation_time() {
    let db = Fixture::new();
    for id in ["a", "b"] {
        db.save_video(&video(id)).unwrap();
    }
    let before = db.load().unwrap().videos.into_iter().find(|v| v.id == "a").unwrap();
    db.save_video(&Video { title: "  Příšerně žluťoučký kůň  ".into(), ..video("a") }).unwrap();
    let after = db.load().unwrap().videos.into_iter().find(|v| v.id == "a").unwrap();
    assert_eq!(after.title, "Příšerně žluťoučký kůň");
    assert_eq!((after.position, after.created_at), (before.position, before.created_at));
    assert!(db.save_video(&Video { title: "   ".into(), ..video("a") }).is_err());
    assert!(db.save_video(&Video { target_date: Some("24.12.".into()), ..video("a") }).is_err());
}

#[test]
fn scripts_keep_scene_order_per_language() {
    let db = Fixture::new();
    db.save_video(&video("a")).unwrap();
    db.save_script(&script("cs", "cs", &["Ahoj", "Dneska", "Čau"])).unwrap();
    db.save_script(&script("en", "en", &["Hi"])).unwrap();
    let mut reordered = script("cs", "cs", &["Ahoj", "Dneska", "Čau"]);
    reordered.scenes.reverse();
    db.save_script(&reordered).unwrap();
    let scripts = db.load().unwrap().scripts;
    assert_eq!(scripts.len(), 2);
    assert_eq!(scripts[0].scenes, reordered.scenes);
    assert_eq!(scripts[1].scenes[0].spoken, "Hi");
    assert!(db.save_script(&script("other", "cs", &[])).is_err());
    // Turned into one text and back.
    let text = Script { text: "Hi\n(cut)\nthere".into(), ..script("en", "en", &[]) };
    db.save_script(&text).unwrap();
    let saved = db.load().unwrap().scripts.remove(1);
    assert_eq!((saved.text.as_str(), saved.scenes.len()), ("Hi\n(cut)\nthere", 0));
}

#[test]
fn a_video_is_posted_only_when_every_post_is_live() {
    let db = Fixture::new();
    let channels = db.load().unwrap().channels;
    db.save_video(&video("a")).unwrap();
    db.save_post(&post("p1", "a", &channels[0].id, "planned")).unwrap();
    db.save_post(&post("p2", "a", &channels[3].id, "posted")).unwrap();
    assert_eq!(order(&db, "posted").len(), 0);
    db.save_post(&post("p1", "a", &channels[0].id, "posted")).unwrap();
    assert_eq!(order(&db, "posted"), ["a"]);
    let undated = Post { publish_at: None, ..post("p1", "a", &channels[0].id, "posted") };
    assert!(db.save_post(&undated).is_err());
    let unsafe_link = Post { url: "file:///C:/Windows".into(), ..post("p1", "a", &channels[0].id, "posted") };
    assert!(db.save_post(&unsafe_link).is_err());
}

#[test]
fn deleting_a_video_removes_everything_that_belongs_to_it() {
    let db = Fixture::new();
    let channel = db.load().unwrap().channels[0].id.clone();
    db.save_video(&video("a")).unwrap();
    db.save_script(&script("s", "cs", &["Ahoj"])).unwrap();
    db.save_post(&post("p", "a", &channel, "posted")).unwrap();
    let todo = |id: &str, video: Option<&str>| Todo {
        id: id.into(),
        title: "Thumbnail".into(),
        video_id: video.map(Into::into),
        due_date: None,
        done_at: None,
        created_at: String::new(),
    };
    db.save_todo(&todo("t1", Some("a"))).unwrap();
    db.save_todo(&todo("t2", None)).unwrap();
    db.save_numbers(&[PostNumbers { post_id: "p".into(), day: "2026-12-25".into(), views: Some(5), ..Default::default() }], &[])
        .unwrap();
    assert!(db.delete_channel(&channel).is_err());
    db.delete_video("a").unwrap();
    let left = db.load().unwrap();
    assert!(left.scripts.is_empty() && left.posts.is_empty() && left.post_numbers.is_empty());
    assert_eq!(left.todos.len(), 1);
    db.delete_channel(&channel).unwrap();
}

#[test]
fn deleting_a_project_keeps_its_videos() {
    let db = Fixture::new();
    let project = db.load().unwrap().projects[0].id.clone();
    db.save_video(&Video { project_id: Some(project.clone()), ..video("a") }).unwrap();
    db.delete_project(&project).unwrap();
    assert_eq!(db.load().unwrap().videos[0].project_id, None);
}

#[test]
fn numbers_replace_the_same_day_and_reject_nonsense() {
    let db = Fixture::new();
    let channel = db.load().unwrap().channels[0].id.clone();
    db.save_video(&video("a")).unwrap();
    db.save_post(&post("p", "a", &channel, "posted")).unwrap();
    let numbers = |views| PostNumbers { post_id: "p".into(), day: "2026-12-25".into(), views: Some(views), ..Default::default() };
    let followers = ChannelNumbers { channel_id: channel, day: "2026-12-25".into(), followers: 120 };
    db.save_numbers(&[numbers(10)], std::slice::from_ref(&followers)).unwrap();
    db.save_numbers(&[numbers(25)], &[ChannelNumbers { followers: 130, ..followers.clone() }]).unwrap();
    let saved = db.load().unwrap();
    assert_eq!((saved.post_numbers.len(), saved.post_numbers[0].views), (1, Some(25)));
    assert_eq!((saved.channel_numbers.len(), saved.channel_numbers[0].followers), (1, 130));
    // One bad value rejects the whole batch.
    assert!(db.save_numbers(&[numbers(99), numbers(-1)], &[]).is_err());
    assert_eq!(db.load().unwrap().post_numbers[0].views, Some(25));
}

#[test]
fn a_restore_brings_back_the_copy_and_saves_the_current_state() {
    let mut db = Fixture::new();
    db.save_video(&video("a")).unwrap();
    let copy = db.backup("manual").unwrap();
    db.save_video(&video("b")).unwrap();
    db.restore(&copy).unwrap();
    assert_eq!(order(&db, "idea"), ["a"]);
    db.save_video(&video("c")).unwrap();
    db.reopen();
    assert_eq!(order(&db, "idea"), ["c", "a"]);
    let safety = db.backups().unwrap().into_iter().find(|b| b.name.starts_with("before-restore")).unwrap();
    db.restore(&safety.name).unwrap();
    assert_eq!(order(&db, "idea"), ["b", "a"]);
    assert!(db.restore("..\\followme.sqlite").is_err());
    fs::write(db.data_dir().join("backups/fake.sqlite"), b"").unwrap();
    assert!(db.restore("fake.sqlite").is_err());
}

#[test]
fn daily_backups_run_once_a_day_and_keep_two_weeks() {
    let db = Fixture::new();
    let manual = db.backup("manual").unwrap();
    for day in 1..=20 {
        fs::write(db.data_dir().join(format!("backups/daily-2020-01-{day:02}.sqlite")), b"old").unwrap();
    }
    db.daily_backup().unwrap();
    db.daily_backup().unwrap();
    let names: Vec<_> = db.backups().unwrap().into_iter().map(|b| b.name).collect();
    assert_eq!(names.iter().filter(|n| n.starts_with("daily-")).count(), 14);
    assert!(names.contains(&manual));
}
