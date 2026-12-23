use std::collections::HashMap;
use std::fs;

use chrono::{Days, Local};
use rusqlite::Connection;

use crate::db::Db;
use crate::error::AppError;
use crate::models::*;
use crate::tests::{Fixture, post, script, video};
use crate::platform::{Account, Fetched, State, Totals, Upload, caption_title as title};
use crate::tiktok;
use crate::youtube::{past_counts, seconds};

fn day(back: u64) -> String {
    Local::now().date_naive().checked_sub_days(Days::new(back)).unwrap().to_string()
}

fn at(back: u64) -> String {
    format!("{}T18:00", day(back))
}

fn live(id: &str, title: &str, back: u64, views: i64) -> Upload {
    Upload {
        id: id.into(),
        url: format!("https://youtu.be/{id}"),
        title: title.into(),
        titled: true,
        description: format!("About {title}"),
        state: State::Live { at: at(back), listed: true },
        short: true,
        views: Some(views),
        likes: Some(views / 10),
        comments: Some(1),
    }
}

fn fetched(uploads: Vec<Upload>) -> Fetched {
    Fetched {
        account: Account {
            id: "UC1".into(),
            title: "Golby".into(),
            handle: "@golby".into(),
            followers: Some(1200),
            page: "https://www.youtube.com/@golby".into(),
            ..Default::default()
        },
        uploads,
        ..Default::default()
    }
}

/// A workspace with its first channel connected. Returns the ids of the channel and its project.
fn connected() -> (Fixture, String, String) {
    let db = Fixture::new();
    let workspace = db.load().unwrap();
    let (channel, project) = (workspace.channels[0].id.clone(), workspace.projects[0].id.clone());
    let account = fetched(vec![]).account;
    assert!(!db.check_account(&channel, &account).unwrap());
    db.link_account(&channel, &account, Some(&project)).unwrap();
    (db, channel, project)
}

fn posts(db: &Db) -> HashMap<String, Post> {
    db.load().unwrap().posts.into_iter().map(|p| (p.external_id.clone(), p)).collect()
}

fn numbers(db: &Db, post_id: &str) -> Vec<PostNumbers> {
    db.load().unwrap().post_numbers.into_iter().filter(|n| n.post_id == post_id).collect()
}

#[test]
fn a_video_listed_twice_is_saved_once() {
    let (db, channel, _) = connected();
    db.save_video(&video("a")).unwrap();
    db.save_post(&Post { title: "Planned".into(), ..post("p", "a", &channel, "planned") }).unwrap();
    let twice = || fetched(vec![live("x", "One", 2, 50), live("y", "Planned", 0, 70), live("x", "One", 2, 50), live("y", "Planned", 0, 70)]);
    let result = db.apply(&channel, &twice()).unwrap();
    assert_eq!((result.added, result.linked), (1, 1));
    assert_eq!(db.apply(&channel, &twice()).unwrap().added, 0);
    let workspace = db.load().unwrap();
    assert_eq!((workspace.videos.len(), workspace.posts.len()), (2, 2));
}

#[test]
fn the_first_sync_imports_the_channel() {
    let (db, channel, project) = connected();
    assert!(db.linked(&channel).unwrap().first);
    let mut data = fetched(vec![
        live("new", "New one", 2, 50),
        live("old", "Old one", 400, 9000),
        Upload { state: State::Scheduled("2099-01-05T17:00".into()), views: None, likes: None, comments: None, ..live("soon", "Soon", 0, 0) },
        Upload { state: State::Hidden, ..live("draft", "Draft", 0, 0) },
        Upload { state: State::Live { at: at(9), listed: false }, ..live("unlisted", "For friends", 9, 3) },
    ]);
    data.kinds.insert("old".into(), "long");
    data.totals.insert("old".into(), Totals { shares: Some(4), saves: None, followers_gained: Some(-2), watch_hours: Some(12.5), avg_watched: Some(41.2) });
    data.past_views = vec![(day(29), HashMap::from([("old".to_string(), 8500)]))];
    data.followers = past_counts(1200, &[(day(5), 10), (day(4), -3), (day(3), 7)]);

    let result = db.apply(&channel, &data).unwrap();
    assert_eq!((result.added, result.linked), (3, 0));
    let workspace = db.load().unwrap();
    let posted: Vec<_> = workspace.videos.iter().filter(|v| v.stage == "posted").collect();
    assert_eq!(posted.iter().map(|v| v.title.as_str()).collect::<Vec<_>>(), ["New one", "Old one"]);
    assert_eq!((posted[0].format.as_str(), posted[1].format.as_str()), ("short", "long"));
    assert!(workspace.videos.iter().all(|v| v.project_id.as_deref() == Some(&project)));
    let soon = workspace.videos.iter().find(|v| v.title == "Soon").unwrap();
    assert_eq!((soon.stage.as_str(), soon.target_date.as_deref()), ("ready", Some("2099-01-05")));

    let posts = posts(&db);
    assert_eq!((posts["soon"].status.as_str(), posts["soon"].publish_at.as_deref()), ("planned", Some("2099-01-05T17:00")));
    assert_eq!((posts["old"].status.as_str(), posts["old"].url.as_str()), ("posted", "https://youtu.be/old"));
    assert_eq!((posts["old"].publish_at.clone(), posts["old"].caption.as_str()), (Some(at(400)), "About Old one"));
    let old = numbers(&db, &posts["old"].id);
    assert_eq!(old.iter().map(|n| (n.day.clone(), n.views)).collect::<Vec<_>>(), [(day(29), Some(8500)), (day(0), Some(9000))]);
    assert_eq!((old[1].shares, old[1].followers_gained, old[1].watch_hours), (Some(4), Some(-2), Some(12.5)));
    assert!(numbers(&db, &posts["soon"].id).is_empty());

    // 1200 today, and each earlier day is worked out from the changes after it.
    let followers: Vec<_> = workspace.channel_numbers.iter().map(|n| (n.day.clone(), n.followers)).collect();
    assert_eq!(followers, [(day(5), 1196), (day(4), 1193), (day(3), 1200), (day(0), 1200)]);
    let link = &workspace.links[0];
    assert_eq!((link.title.as_str(), link.error.as_str(), link.synced_at.is_some()), ("Golby", "", true));
    assert_eq!(workspace.channels[0].url, "https://www.youtube.com/@golby");
    assert!(!db.linked(&channel).unwrap().first);
}

#[test]
fn existing_posts_are_linked_instead_of_doubled() {
    let (db, channel, _) = connected();
    for id in ["a", "b", "c"] {
        db.save_video(&video(id)).unwrap();
    }
    db.save_script(&script("s", "cs", &["Ahoj"])).unwrap();
    let mine = |id: &str, video: &str, status: &str, title: &str, url: &str| Post {
        title: title.into(),
        url: url.into(),
        caption: "My own text".into(),
        ..post(id, video, &channel, status)
    };
    // Planned under the video's own title, typed in with a link, and planned with a different upload time.
    db.save_post(&mine("p1", "a", "planned", "", "")).unwrap();
    db.save_post(&mine("p2", "b", "posted", "Something else", "https://www.youtube.com/shorts/bbb")).unwrap();
    db.save_post(&mine("p3", "c", "planned", "Hrad za 24 hodin", "")).unwrap();
    let scheduled = Upload { state: State::Scheduled("2099-02-01T12:00".into()), ..live("ccc", "Hrad za 24 hodin #minecraft", 0, 0) };
    let data = fetched(vec![
        live("ancient", "Video a", 900, 5),
        live("aaa", "VIDEO A #shorts", 0, 70),
        live("bbb", "Title on YouTube", 30, 80),
        scheduled,
    ]);
    let result = db.apply(&channel, &data).unwrap();
    // The old video with the same name is a video of its own, not the planned one.
    assert_eq!((result.added, result.linked), (1, 3));
    let posts = posts(&db);
    assert_eq!((posts["aaa"].id.as_str(), posts["bbb"].id.as_str(), posts["ccc"].id.as_str()), ("p1", "p2", "p3"));
    assert_eq!((posts["aaa"].status.as_str(), posts["aaa"].publish_at.clone()), ("posted", Some(at(0))));
    assert_eq!((posts["bbb"].title.as_str(), posts["bbb"].url.as_str()), ("Title on YouTube", "https://www.youtube.com/shorts/bbb"));
    // Not live yet, so the text written here stays.
    assert_eq!((posts["ccc"].title.as_str(), posts["ccc"].caption.as_str()), ("Hrad za 24 hodin", "My own text"));
    assert_eq!((posts["ccc"].status.as_str(), posts["ccc"].publish_at.as_deref()), ("planned", Some("2099-02-01T12:00")));
    let workspace = db.load().unwrap();
    let stage = |id: &str| workspace.videos.iter().find(|v| v.id == id).unwrap().stage.clone();
    assert_eq!((stage("a"), stage("c")), ("posted".to_string(), "idea".to_string()));
    assert_eq!(workspace.videos.iter().find(|v| v.id == "a").unwrap().title, "Video a");
    assert_eq!(workspace.scripts[0].scenes[0].spoken, "Ahoj");
    assert_eq!(db.apply(&channel, &data).unwrap(), Default::default());
}

#[test]
fn syncing_again_only_saves_what_changed() {
    let (db, channel, _) = connected();
    db.apply(&channel, &fetched(vec![live("a", "A", 3, 100)])).unwrap();
    let id = posts(&db)["a"].id.clone();
    // Yesterday's row stands in for a sync from the day before.
    let row = PostNumbers { click_rate: Some(6.5), ..numbers(&db, &id)[0].clone() };
    db.save_numbers(&[PostNumbers { day: day(1), ..row.clone() }], &[]).unwrap();
    db.delete_post_numbers(&id, &day(0)).unwrap();
    db.apply(&channel, &fetched(vec![live("a", "A", 3, 100)])).unwrap();
    assert_eq!(numbers(&db, &id).len(), 1);
    db.apply(&channel, &fetched(vec![live("a", "A", 3, 130)])).unwrap();
    db.save_numbers(&[PostNumbers { views: Some(130), ..row }], &[]).unwrap();
    // The click rate can only be typed in, so a sync has to keep it.
    db.apply(&channel, &fetched(vec![live("a", "A", 3, 150)])).unwrap();
    let rows = numbers(&db, &id);
    assert_eq!((rows.len(), rows[1].views, rows[1].click_rate), (2, Some(150), Some(6.5)));
}

#[test]
fn deleted_things_stay_deleted() {
    let (db, channel, _) = connected();
    let data = fetched(vec![live("a", "A", 3, 1), live("b", "B", 2, 1), live("c", "C", 1, 1)]);
    db.apply(&channel, &data).unwrap();
    let all = posts(&db);
    db.delete_video(&all["a"].video_id).unwrap();
    db.delete_post(&all["b"].id).unwrap();
    assert_eq!(db.apply(&channel, &data).unwrap().added, 0);
    assert_eq!(db.load().unwrap().posts.len(), 1);
    // Gone from YouTube: nothing is deleted here, it is only marked.
    db.apply(&channel, &fetched(vec![])).unwrap();
    assert!(posts(&db)["c"].missing);
    db.apply(&channel, &data).unwrap();
    assert!(!posts(&db)["c"].missing);
}

#[test]
fn youtube_corrects_a_guessed_format_once() {
    let (db, channel, _) = connected();
    let mut data = fetched(vec![live("a", "A", 3, 1)]);
    db.apply(&channel, &data).unwrap();
    let format = |db: &Db| db.load().unwrap().videos[0].format.clone();
    assert_eq!(format(&db), "short");
    data.kinds.insert("a".into(), "long");
    data.uploads[0].title = "A, renamed".into();
    db.apply(&channel, &data).unwrap();
    assert_eq!((format(&db).as_str(), db.load().unwrap().videos[0].title.as_str()), ("long", "A, renamed"));
    let edited = Video { format: "short".into(), title: "My name".into(), ..db.load().unwrap().videos[0].clone() };
    db.save_video(&edited).unwrap();
    data.uploads[0].title = "A, again".into();
    db.apply(&channel, &data).unwrap();
    assert_eq!((format(&db).as_str(), db.load().unwrap().videos[0].title.as_str()), ("short", "My name"));
}

#[test]
fn disconnecting_removes_synced_numbers_and_keeps_the_rest() {
    let (db, channel, _) = connected();
    let data = fetched(vec![live("a", "A", 3, 100)]);
    db.apply(&channel, &data).unwrap();
    let id = posts(&db)["a"].id.clone();
    let typed = PostNumbers { post_id: id.clone(), day: day(2), views: Some(40), ..Default::default() };
    db.save_numbers(&[typed], &[]).unwrap();
    db.unlink_account(&channel).unwrap();
    let left = db.load().unwrap();
    assert_eq!((left.videos.len(), left.posts.len(), left.links.len(), left.channel_numbers.len()), (1, 1, 0, 0));
    assert_eq!(numbers(&db, &id).iter().map(|n| n.views).collect::<Vec<_>>(), [Some(40)]);
    assert!(db.apply(&channel, &data).is_err());
    // Connecting again finds the same post by its link.
    db.link_account(&channel, &data.account, None).unwrap();
    let again = db.apply(&channel, &data).unwrap();
    assert_eq!((again.added, again.linked, db.load().unwrap().posts.len()), (0, 1, 1));
}

#[test]
fn the_wrong_channel_is_refused() {
    let (db, first, _) = connected();
    let second = db.load().unwrap().channels[1].id.clone();
    let (same, other) = (fetched(vec![]).account, Account { id: "UC2".into(), title: "Golby EN".into(), ..Default::default() });
    let taken = db.check_account(&second, &same).unwrap_err().to_string();
    assert!(taken.contains("already connected as Main channel"), "{taken}");
    let swapped = db.check_account(&first, &other).unwrap_err().to_string();
    assert!(swapped.contains("Golby EN") && swapped.contains("connected to Golby"), "{swapped}");
    assert!(db.check_account(&first, &same).unwrap());
    db.sync_failed(&first, &AppError::SignedOut("Google")).unwrap();
    assert!(db.load().unwrap().links[0].signed_out);
    db.signed_in_again(&first).unwrap();
    assert!(!db.load().unwrap().links[0].signed_out);
}

#[test]
fn a_workspace_from_the_first_version_is_backed_up_and_upgraded() {
    let path = std::env::temp_dir().join(format!("followme-test-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&path).unwrap();
    {
        let old = Connection::open(path.join("followme.sqlite")).unwrap();
        old.execute_batch(include_str!("../migrations/001_initial.sql")).unwrap();
        old.execute_batch(
            "INSERT INTO channels (id, platform, name) VALUES ('c', 'youtube', 'Mine');
             INSERT INTO videos (id, title, format, stage, created_at, updated_at) VALUES ('v', 'Hrad', 'short', 'idea', '', '');
             INSERT INTO posts (id, video_id, channel_id, status, created_at) VALUES ('p', 'v', 'c', 'planned', '');
             PRAGMA application_id = 0x464D4531;
             PRAGMA user_version = 1;",
        )
        .unwrap();
    }
    let db = Db::open(&path).unwrap();
    let workspace = db.load().unwrap();
    assert_eq!((workspace.videos[0].title.as_str(), workspace.posts[0].external_id.as_str()), ("Hrad", ""));
    let copy = db.backups().unwrap().into_iter().find(|b| b.name.starts_with("before-update")).unwrap();
    // The copy is still in the old format, and restoring it upgrades it again.
    db.restore(&copy.name).unwrap();
    assert_eq!(db.load().unwrap().posts.len(), 1);
    drop(db);
    assert_eq!(Db::open(&path).unwrap().backups().unwrap().len(), 2);
    fs::remove_dir_all(&path).unwrap();
}

#[test]
fn a_workspace_from_the_version_before_keeps_working() {
    let path = std::env::temp_dir().join(format!("followme-test-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&path).unwrap();
    {
        let old = Connection::open(path.join("followme.sqlite")).unwrap();
        old.execute_batch(include_str!("../migrations/001_initial.sql")).unwrap();
        old.execute_batch(include_str!("../migrations/002_youtube.sql")).unwrap();
        old.execute_batch(
            "PRAGMA foreign_keys = ON;
             INSERT INTO channels (id, platform, name) VALUES ('c', 'youtube', 'Mine');
             INSERT INTO videos (id, title, format, stage, created_at, updated_at) VALUES ('v', 'Hrad', 'short', 'posted', '', '');
             INSERT INTO posts (id, video_id, channel_id, status, publish_at, external_id, created_at)
               VALUES ('p', 'v', 'c', 'posted', '2026-12-01T18:00', 'hrad', '');
             INSERT INTO youtube_links (channel_id, youtube_id, title, synced_at) VALUES ('c', 'UC1', 'Golby', '2026-12-23T01:23:02');
             INSERT INTO youtube_ignored (channel_id, external_id) VALUES ('c', 'gone');
             INSERT INTO scripts (id, video_id, language, updated_at) VALUES ('empty', 'v', 'cs', ''), ('full', 'v', 'en', '');
             INSERT INTO scenes (id, script_id, position, spoken) VALUES ('1', 'empty', 0, ' '), ('2', 'full', 0, 'Hi'), ('3', 'full', 1, '');
             PRAGMA application_id = 0x464D4531;
             PRAGMA user_version = 2;",
        )
        .unwrap();
    }
    let db = Db::open(&path).unwrap();
    let link = db.linked("c").unwrap();
    assert_eq!((link.platform.as_str(), link.account_id.as_str(), link.first), ("youtube", "UC1", false));
    // An empty scene makes room for the text field, written ones stay.
    let scenes: Vec<_> = db.load().unwrap().scripts.iter().map(|s| (s.id.clone(), s.scenes.len())).collect();
    assert_eq!(scenes, [("empty".to_string(), 0), ("full".to_string(), 2)]);
    // A post deleted now is remembered next to the one deleted before the update.
    db.delete_post("p").unwrap();
    let result = db.apply("c", &fetched(vec![live("hrad", "Hrad", 22, 5), live("gone", "Gone", 9, 5), live("new", "New", 1, 5)])).unwrap();
    assert_eq!(result.added, 1);
    drop(db);
    fs::remove_dir_all(&path).unwrap();
}

/// A reel, which has a caption instead of a title.
fn reel(id: &str, caption: &str, back: u64, views: i64) -> Upload {
    Upload {
        url: format!("https://www.instagram.com/reel/{id}/"),
        title: title(caption).unwrap_or_else(|| "Reel".into()),
        titled: false,
        description: caption.into(),
        ..live(id, "", back, views)
    }
}

/// The workspace of `connected` with Instagram connected too. Returns the ids of both channels.
fn with_instagram() -> (Fixture, String, String) {
    let (db, youtube, project) = connected();
    let instagram = db.load().unwrap().channels.iter().find(|c| c.platform == "instagram").unwrap().id.clone();
    let account = Account { id: "1784".into(), title: "Golby".into(), handle: "@golby".into(), ..Default::default() };
    db.link_account(&instagram, &account, Some(&project)).unwrap();
    (db, youtube, instagram)
}

#[test]
fn the_same_short_on_two_platforms_is_one_video() {
    let (db, youtube, instagram) = with_instagram();
    let long = Upload { short: false, ..live("long", "Hrad za 24 hodin!", 2, 900) };
    db.apply(&youtube, &fetched(vec![live("yt", "Hrad za 24 hodin #shorts", 3, 100), long, live("old", "Můj nový dům v lese", 90, 10)])).unwrap();
    let reels = || {
        let mut data = fetched(vec![
            reel("AAA", "Hrad za 24 hodin 🏰 sleduj mě pro další #minecraft", 2, 700),
            reel("BBB", "Můj nový dům v lese", 1, 50),
            reel("CCC", "Hrad za 24 hodin 🏰", 1, 20),
            Upload { state: State::Live { at: at(5), listed: false }, short: false, ..reel("PHOTO", "Jen fotka", 5, 3) },
        ]);
        data.totals.insert("AAA".into(), Totals { saves: Some(12), shares: Some(3), ..Default::default() });
        data.followers = vec![(day(2), 480), (day(1), 490)];
        data.account.followers = Some(500);
        data
    };
    let result = db.apply(&instagram, &reels()).unwrap();
    assert_eq!((result.added, result.linked), (3, 0));
    let found = posts(&db);
    assert!(!found.contains_key("PHOTO"));
    // Three months apart, but nothing else has this title. The second reel of the castle gets its own video.
    let of = |id: &str| found[id].video_id.clone();
    assert_eq!(of("BBB"), of("old"));
    assert!(of("AAA") != of("CCC") && of("AAA") != of("long") && of("CCC") != of("long"));
    let shared = [of("AAA"), of("CCC")].contains(&of("yt"));
    assert!(shared, "one of the reels belongs to the Short");
    assert_eq!(db.load().unwrap().videos.len(), 4);
    let saved = numbers(&db, &found["AAA"].id);
    assert_eq!((saved[0].views, saved[0].saves, saved[0].shares), (Some(700), Some(12), Some(3)));
    let followers: Vec<_> = db.load().unwrap().channel_numbers.iter().filter(|n| n.channel_id == instagram).map(|n| n.followers).collect();
    assert_eq!(followers, [480, 490, 500]);
    // Nothing changes on the next sync, and a disconnect leaves YouTube alone.
    let again = db.apply(&instagram, &reels()).unwrap();
    assert_eq!((again.added, again.linked, db.load().unwrap().posts.len()), (0, 0, 6));
    db.unlink_account(&instagram).unwrap();
    assert!(numbers(&db, &found["AAA"].id).is_empty() && !numbers(&db, &found["yt"].id).is_empty());
    assert!(db.load().unwrap().channel_numbers.iter().all(|n| n.channel_id == youtube));
}

#[test]
fn a_short_uploaded_after_its_reel_joins_it() {
    let (db, youtube, instagram) = with_instagram();
    db.apply(&instagram, &fetched(vec![reel("AAA", "Hrad za 24 hodin a co se stalo potom #minecraft\nSleduj mě", 1, 700)])).unwrap();
    db.apply(&youtube, &fetched(vec![live("yt", "Hrad za 24 hodin", 0, 100), live("part", "Hrad", 0, 5)])).unwrap();
    let found = posts(&db);
    assert_eq!(found["yt"].video_id, found["AAA"].video_id);
    assert_ne!(found["part"].video_id, found["AAA"].video_id);
    // The video keeps the name it had, and so does each post.
    let video = db.load().unwrap().videos.into_iter().find(|v| v.id == found["yt"].video_id).unwrap();
    assert_eq!((video.title.as_str(), video.stage.as_str()), ("Hrad za 24 hodin a co se stalo potom", "posted"));
    assert_eq!((found["yt"].title.as_str(), found["yt"].status.as_str()), ("Hrad za 24 hodin", "posted"));
}

#[test]
fn a_planned_reel_is_found_by_its_caption_or_link() {
    let (db, _, instagram) = with_instagram();
    for id in ["a", "b", "c"] {
        db.save_video(&video(id)).unwrap();
    }
    let mine = |id: &str, video: &str, status: &str, title: &str, caption: &str, url: &str| Post {
        title: title.into(),
        caption: caption.into(),
        url: url.into(),
        ..post(id, video, &instagram, status)
    };
    db.save_post(&mine("p1", "a", "planned", "", "Tohle nikdo nečekal!\n\n#minecraft #hrad", "")).unwrap();
    db.save_post(&mine("p2", "b", "planned", "Stavba mostu přes řeku", "", "")).unwrap();
    db.save_post(&mine("p3", "c", "posted", "", "", "https://instagram.com/p/PHOTO?igsh=1")).unwrap();
    let photo = Upload { state: State::Live { at: at(5), listed: false }, short: false, ..reel("PHOTO", "Jen fotka", 5, 3) };
    let result = db
        .apply(&instagram, &fetched(vec![reel("AAA", "Tohle nikdo nečekal 😱\n#minecraft", 0, 7), reel("BBB", "Stavba mostu přes řeku trvala věčnost", 0, 8), photo]))
        .unwrap();
    assert_eq!((result.added, result.linked), (0, 3));
    let found = posts(&db);
    assert_eq!([&found["AAA"].id, &found["BBB"].id, &found["PHOTO"].id], ["p1", "p2", "p3"]);
    assert_eq!((found["BBB"].title.as_str(), found["BBB"].status.as_str()), ("Stavba mostu přes řeku", "posted"));
    assert_eq!((found["AAA"].title.as_str(), found["PHOTO"].url.as_str()), ("Tohle nikdo nečekal 😱", "https://instagram.com/p/PHOTO?igsh=1"));
}

#[test]
fn a_caption_gives_a_title() {
    assert_eq!(title("Hrad za 24 hodin 🏰 #minecraft #hrad\nSleduj"), Some("Hrad za 24 hodin 🏰".into()));
    assert_eq!(title("#minecraft\n🔥🔥\nStavím #hrad dnes"), Some("Stavím #hrad dnes".into()));
    assert_eq!(title("Nafarmi extra auru 😎#minehub #czsk"), Some("Nafarmi extra auru 😎".into()));
    assert_eq!(title("Lekce C# 2#1 #fy"), Some("Lekce C# 2#1".into()));
    assert_eq!((title(""), title("#jen #hashtagy")), (None, None));
    let long = title(&"slovo ".repeat(30)).unwrap();
    assert!(long.ends_with("slovo…") && long.chars().count() <= 81, "{long}");
}

#[test]
fn durations_are_read_in_seconds() {
    assert_eq!((seconds("PT45S"), seconds("PT1M5S"), seconds("PT1H2M3S"), seconds("P1DT1S")), (45, 65, 3723, 86_401));
    assert_eq!((seconds("P0D"), seconds("")), (0, 0));
}

/// A video as TikTok describes it.
fn tiktok(id: &str, caption: &str, back: u64, seconds: i64, views: i64) -> Option<Upload> {
    let time = Local::now().checked_sub_days(Days::new(back)).unwrap().timestamp();
    let video = serde_json::json!({
        "id": id, "title": caption, "video_description": caption, "create_time": time, "duration": seconds,
        "share_url": format!("https://www.tiktok.com/@golby/video/{id}?utm_source=app"),
        "view_count": views, "like_count": 3, "comment_count": 0, "share_count": 1,
    });
    tiktok::upload(&video, "https://www.tiktok.com/@golby")
}

#[test]
fn a_tiktok_joins_its_short_and_the_post_planned_here() {
    let (db, youtube, project) = connected();
    let channel = db.load().unwrap().channels.iter().find(|c| c.platform == "tiktok").unwrap().id.clone();
    db.link_account(&channel, &Account { id: "o1".into(), title: "Golby".into(), ..Default::default() }, Some(&project)).unwrap();
    db.apply(&youtube, &fetched(vec![live("short", "Přidal jsem Turrety do Minecraftu", 1, 900)])).unwrap();
    db.save_video(&video("mine")).unwrap();
    // Copied with TikTok's share button, so the link doesn't say which video it is.
    let shared = Post { title: "Koňo maska".into(), url: "https://vm.tiktok.com/ZNabc/".into(), ..post("p", "mine", &channel, "posted") };
    db.save_post(&shared).unwrap();

    let uploads = [
        tiktok("71", "Přidal jsem Turrety do Minecraftu #minehub #czsk", 1, 24, 109),
        tiktok("72", "Koňo maska #minecraft", 2, 22, 343),
        tiktok("73", "Jen fotka", 3, 0, 5),
        tiktok("74", "#fyp", 4, 400, 6),
    ];
    let result = db.apply(&channel, &fetched(uploads.into_iter().flatten().collect())).unwrap();
    assert_eq!((result.added, result.linked), (2, 1));
    let ws = db.load().unwrap();
    let found = |id: &str| ws.posts.iter().find(|p| p.channel_id == channel && p.external_id == id);
    let short = ws.posts.iter().find(|p| p.external_id == "short").unwrap();
    assert_eq!(found("71").unwrap().video_id, short.video_id);
    assert_eq!((found("72").unwrap().id.as_str(), found("72").unwrap().url.as_str()), ("p", "https://www.tiktok.com/@golby/video/72"));
    assert!(found("73").is_none());
    let long = ws.videos.iter().find(|v| v.id == found("74").unwrap().video_id).unwrap();
    assert!(long.format == "long" && long.title.starts_with("TikTok from 20"));
    let again = db.apply(&channel, &fetched([tiktok("71", "Přidal jsem Turrety do Minecraftu #minehub #czsk", 1, 24, 120)].into_iter().flatten().collect())).unwrap();
    assert_eq!((again.added, again.linked), (0, 0));
}

#[test]
fn an_old_short_posted_again_months_later_joins_only_when_it_is_certain() {
    let (db, youtube, project) = connected();
    let channel = db.load().unwrap().channels.iter().find(|c| c.platform == "tiktok").unwrap().id.clone();
    db.link_account(&channel, &Account { id: "o1".into(), title: "Golby".into(), ..Default::default() }, Some(&project)).unwrap();
    let shorts = vec![
        live("aura", "Nafarmi extra auru 😎  #czsk #aura", 66, 900),
        live("mask", "Už máš také svoji koňo masku? mc.minehub.cz #minecraft", 186, 40),
        live("day1", "Stavba dne na serveru", 200, 1),
        live("day2", "Stavba dne na serveru", 150, 1),
        live("test", "Malý test", 90, 1),
        live("farm", "Nejrychlejší farma na světě", 100, 1),
    ];
    db.apply(&youtube, &fetched(shorts)).unwrap();
    let uploads = [
        tiktok("1", "Nafarmi extra auru 😎#minehub #czsk", 0, 36, 55),
        tiktok("2", "Už máš také svoji koňo masku? mc.minehub.cz 1.21.4+ #minecraft", 1, 22, 343),
        // A series, two words, and one title used twice could each be a new video.
        tiktok("3", "Stavba dne na serveru", 2, 22, 3),
        tiktok("4", "Malý test", 3, 22, 3),
        tiktok("5", "Nejrychlejší farma na světě", 4, 22, 3),
        tiktok("6", "Nejrychlejší farma na světě", 5, 22, 3),
    ];
    db.apply(&channel, &fetched(uploads.into_iter().flatten().collect())).unwrap();
    let found = posts(&db);
    let of = |id: &str| found[id].video_id.as_str();
    assert_eq!((of("1"), of("2")), (of("aura"), of("mask")));
    assert_eq!(db.load().unwrap().videos.len(), 6 + 4);
}
