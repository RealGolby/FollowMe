# FollowMe

A Windows workspace for planning, scripting and tracking videos across YouTube, TikTok, Instagram, Facebook and X. It keeps everything on this PC and works offline, apart from syncing YouTube, TikTok and Instagram.

## Update

`npm run update` builds FollowMe and swaps it in for the installed one. The app can stay open; close and reopen it to get the new version. The one before is kept next to it as `followme-previous.exe`.

Only a new PC needs the installer: `npm run tauri build` puts it in `src-tauri\target\release\bundle\nsis`.

## How it is organised

- A **video** holds the idea, scripts, to-dos, notes, a link to its folder and its finished files. It moves from Ideas to Posted on the board.
- A **script** is one text. Notes in (round) or [square] brackets don't count towards its length. The menu next to it can split it into scenes, each with what you say, what we see and the text on screen, and turn it back into one text. A video can have one script per language.
- A **post** is one upload of a video to one channel, with its own title, caption, date, link and numbers. When every post of a video is live, the video moves to Posted.
- The **Filter** button on every page hides projects, channels, Shorts or long videos everywhere at once. Hidden projects and channels stay hidden after a restart, and hidden channels still sync. A video on several channels stays while one of them is visible, and its numbers count the visible ones.
- A **project** (MineHub, English Minecraft, Attheria) limits every page to its videos and colours the window.
- A **channel** has a sign-in account label, because one Google account can own several YouTube channels.

Numbers are totals as the platform shows them, at most one row per post and day. Connected YouTube, TikTok and Instagram channels fill in their own; everything else is typed in. A click on a column of **Views per video** sorts by it, a second click turns the order around, and the choice is kept. The upload date is the day a video first went up on a channel that is shown.

## Files

**Files** shows the finished videos in the folders you choose there, including their subfolders. The files stay where they are.

- **Linking:** a file belongs to one video, and a video can have several files. FollowMe suggests the upload that came within 12 hours after a file was finished and links it only when you say so.
- **Managing:** play it here or in your own player, show it in Explorer, rename it, or move it to the Recycle Bin after a question. Nothing is ever deleted for good.
- **Outside the app:** a file that you rename or move within these folders keeps its video.
- **Backups** hold the links, not the video files.

## YouTube

Open a YouTube channel in the sidebar and press **Connect YouTube**. The first time, the app walks you through registering it at Google (Google Cloud project, two APIs, one client of the type Desktop app). After that each channel needs one sign-in, also when two channels share a Google account.

- **What comes in:** public and scheduled videos with title, description, date, views, likes, comments, shares, watch time, average watched, new subscribers and a year of subscriber history. Private and unlisted videos are only used when they match a post you already have.
- **Matching:** by link first, then by title without hashtags. Scripts, to-dos, notes and folders are never touched.
- **When:** at start and every hour while the app is open, or with the sync button. Google's reports run two to three days behind; views and likes are current.
- **Not available from Google:** the thumbnail click rate. Type it in under Numbers of a post.
- **Access:** read-only. The sign-ins and the client secret are in the Windows Credential Manager under "FollowMe", not in the workspace or its backups. On another PC, connect again.
- **Published:** the Google project has been in production since 23 December 2026, so sign-ins don't end after seven days. Google requires a public home page and privacy policy for that. They are in `site/` and online at <https://realgolby.github.io/FollowMe/>. Keep them there, and update `privacy.html` when FollowMe reads something new.

## TikTok

Open a TikTok channel in the sidebar and press **Connect TikTok**. The first time, the app lists the steps for registering it at TikTok: an app with a sandbox, Login Kit for Desktop with the redirect `http://127.0.0.1:*/callback/`, the scopes `user.info.profile`, `user.info.stats` and `video.list`, and your account as a target user. A sandbox needs no review and returns real numbers, tested on 23 December 2026.

- **What comes in:** public videos with caption, date, link, views, likes, comments and shares, and the number of followers.
- **Not imported:** private videos and photos.
- **One video, two platforms:** a TikTok joins the Short or Reel with the same title, without hashtags. More than 30 days apart, it has to be a title of three words or more that nothing else has.
- **Not available from TikTok:** watch time, saves, new followers per video, and any numbers from before the connection.
- **Access:** read-only. The sign-in lasts 180 days and is renewed with every sync. It and the client secret are in the Windows Credential Manager under "FollowMe".

## Instagram

Open an Instagram channel in the sidebar and press **Connect Instagram**. The app lists the steps for registering it at Meta: an app with the use case "Manage messaging & content on Instagram", a login configuration with `instagram_manage_insights`, your account as a tester, and a token that you paste into FollowMe. It needs a creator or business account. Meta doesn't review apps that only read their owner's account.

- **What comes in:** Reels and other videos with caption, date, link, views, likes, comments, shares, saves and watch time, and the daily number of followers. Meta gives followers per day since July 2026, for accounts with 100 or more.
- **Not imported:** photos and carousels. They're only matched when a post here has their link.
- **One video, two platforms:** a Reel and a Short with the same title become two posts of one video, by the same rule as for TikTok. It works in both directions.
- **Not available from Meta:** new followers per Reel, average watched and click rate. Views from before the connection aren't split by day.
- **Access:** read-only by design. Meta puts access to messages into every token of this kind, but FollowMe never asks for them. The token is in the Windows Credential Manager under "FollowMe".

## Shortcuts

| Keys | Action |
| --- | --- |
| Ctrl K | Search everything, including the words inside scripts |
| Ctrl N | New video or to-do |
| Ctrl 1 to 8 | Switch page |
| Ctrl Enter | Add a scene below, in a script split into scenes |
| Space, arrows | Scroll on, or go to the next scene, while reading |

## Data and backups

Everything is in `Documents\FollowMe`. To move it to another PC, copy the whole folder, because the newest changes can sit in the `-wal` file next to `followme.sqlite`. A complete copy goes to `backups` on the first start of each day, and the last 14 are kept. Settings can make and restore backups. A restore saves the current state first.

An update of the app and connecting a channel save a copy first too.

Set `FOLLOWME_DATA_DIR` to run against another folder, for example while testing. `FOLLOWME_GOOGLE_URL` (only `http://127.0.0.1:…`, only together with the first one) replaces Google with a stand-in, and `FOLLOWME_META_URL` does the same for Meta.

## Development

Needs Node 22, Rust, the Windows C++ build tools and WebView2. The stack is the same as Attheria Dev Hub: Tauri 2, React and SQLite.

```powershell
npm install
npm run tauri dev
npm run typecheck
npm test
npm run test:rust
npm run update
```

- `src-tauri/src/store.rs` holds every read and write, with the rules that protect the data.
- `platform.rs` describes what a sync brings in. `youtube.rs` (with Google's side in `google.rs`), `tiktok.rs` and `instagram.rs` fill it, `signin.rs` handles signing in through the browser, `sync.rs` merges it into the workspace, and `http.rs` holds the shared web client.
- `site/` holds the public pages. After committing a change, put it online with `git subtree push --prefix site origin gh-pages`.
- `src-tauri/migrations` holds the schema. Add a numbered file and list it in `db.rs`.
- `src/domain` holds logic without any interface. `src/app/store.ts` is the only place that calls the backend to change data.
