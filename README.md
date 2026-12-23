# FollowMe

A Windows workspace for planning, scripting and tracking videos across YouTube, TikTok, Instagram, Facebook and X. It keeps everything on this PC and works offline, apart from syncing YouTube.

## Update

`npm run update` builds FollowMe and swaps it in for the installed one. The app can stay open; close and reopen it to get the new version. The one before is kept next to it as `followme-previous.exe`.

Only a new PC needs the installer: `npm run tauri build` puts it in `src-tauri\target\release\bundle\nsis`.

## How it is organised

- A **video** holds the idea, scripts, to-dos, notes and a link to its folder. It moves from Ideas to Posted on the board.
- A **script** is a list of scenes: what you say, what we see and the text on screen. A video can have one script per language.
- A **post** is one upload of a video to one channel, with its own title, caption, date, link and numbers. When every post of a video is live, the video moves to Posted.
- A **project** (MineHub, English Minecraft, Attheria) limits every page to its videos and colours the window.
- A **channel** has a sign-in account label, because one Google account can own several YouTube channels.

Numbers are totals as the platform shows them, at most one row per post and day. Connected YouTube channels fill in their own; everything else is typed in.

## YouTube

Open a YouTube channel in the sidebar and press **Connect YouTube**. The first time, the app walks you through registering it at Google (Google Cloud project, two APIs, one client of the type Desktop app). After that each channel needs one sign-in, also when two channels share a Google account.

- **What comes in:** public and scheduled videos with title, description, date, views, likes, comments, shares, watch time, average watched, new subscribers and a year of subscriber history. Private and unlisted videos are only used when they match a post you already have.
- **Matching:** by link first, then by title without hashtags. Scripts, to-dos, notes and folders are never touched.
- **When:** at start and every hour while the app is open, or with the sync button. Google's reports run two to three days behind; views and likes are current.
- **Not available from Google:** the thumbnail click rate. Type it in under Numbers of a post.
- **Access:** read-only. The sign-ins and the client secret are in the Windows Credential Manager under "FollowMe", not in the workspace or its backups. On another PC, connect again.
- **Test users:** while the Google project is in Testing, only accounts listed under **Test users** on its Audience page can sign in, and each sign-in ends after seven days.
- **Ending the weekly sign-in:** press **Publish app** on the Audience page. Google allows it once the Branding page has a home page and a privacy policy link. Then sign in once more per channel.

## Shortcuts

| Keys | Action |
| --- | --- |
| Ctrl K | Search everything, including the words inside scripts |
| Ctrl N | New video or to-do |
| Ctrl 1 to 7 | Switch page |
| Ctrl Enter | Add a scene below |
| Space, arrows | Next and previous scene while reading |

## Data and backups

Everything is in `Documents\FollowMe`. To move it to another PC, copy the whole folder, because the newest changes can sit in the `-wal` file next to `followme.sqlite`. A complete copy goes to `backups` on the first start of each day, and the last 14 are kept. Settings can make and restore backups. A restore saves the current state first.

An update of the app and connecting YouTube save a copy first too.

Set `FOLLOWME_DATA_DIR` to run against another folder, for example while testing. `FOLLOWME_GOOGLE_URL` (only `http://127.0.0.1:…`, only together with the first one) replaces Google with a stand-in.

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
- `google.rs` signs in, `youtube.rs` reads a channel, `sync.rs` merges it into the workspace.
- `src-tauri/migrations` holds the schema. Add a numbered file and list it in `db.rs`.
- `src/domain` holds logic without any interface. `src/app/store.ts` is the only place that calls the backend to change data.
