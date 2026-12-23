import { getCurrentWindow } from "@tauri-apps/api/window";
import clsx from "clsx";
import {
  CalendarDays,
  ChartNoAxesColumn,
  Clapperboard,
  Film,
  House,
  ListTodo,
  Minus,
  Plus,
  ScrollText,
  Search,
  Send,
  Settings,
  Square,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, type CSSProperties } from "react";

import { flushAutosaves } from "@/app/autosave";
import { loadLibrary } from "@/app/files";
import { go, load, openOverlay, scopeTo, settled, useApp, useIndex, useWorkspace, type View } from "@/app/store";
import { syncDue } from "@/app/sync";
import { filterBy } from "@/domain/filter";
import { formatCompact, latestFollowers } from "@/domain/numbers";
import { languageName, PLATFORM_LABEL } from "@/domain/types";
import { CalendarPage } from "@/pages/calendar";
import { ConnectDialog } from "@/pages/connect-dialog";
import { CreateDialog } from "@/pages/create-dialog";
import { FilesPage } from "@/pages/files";
import { NumbersDialog } from "@/pages/numbers-dialog";
import { NumbersPage } from "@/pages/numbers";
import { PostDialog } from "@/pages/post-dialog";
import { PostsPage } from "@/pages/posts";
import { ScriptsPage } from "@/pages/scripts";
import { SearchDialog } from "@/pages/search-dialog";
import { SettingsPage } from "@/pages/settings";
import { TodayPage } from "@/pages/today";
import { TodosPage } from "@/pages/todos";
import { VideoPage } from "@/pages/video";
import { VideosPage } from "@/pages/videos";
import { Button, IconButton, PlatformGlyph } from "@/ui/kit";

type Tab = Exclude<View["name"], "video" | "settings">;
const TABS: [Tab, string, LucideIcon][] = [
  ["today", "Today", House],
  ["videos", "Videos", Clapperboard],
  ["scripts", "Scripts", ScrollText],
  ["posts", "Posts", Send],
  ["todos", "To-dos", ListTodo],
  ["calendar", "Calendar", CalendarDays],
  ["numbers", "Numbers", ChartNoAxesColumn],
  ["files", "Files", Film],
];

export function App() {
  const { ws, error } = useApp();

  useEffect(() => {
    void load();
    const closing = getCurrentWindow().onCloseRequested(async () => {
      flushAutosaves();
      await settled();
    });
    return () => void closing.then((stop) => stop());
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.shiftKey || !useApp.getState().ws) return;
      const tab = TABS[Number(event.key) - 1];
      if (event.key === "k") openOverlay({ name: "search" });
      else if (event.key === "n") openOverlay({ name: "create", kind: "video" });
      else if (tab) go({ name: tab[0] });
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (ws) return <Workspace />;
  return (
    <div className="flex h-full flex-col">
      <div className="ambient" />
      <div className="flex" data-tauri-drag-region>
        <WindowButtons />
      </div>
      {error && (
        <div className="m-auto max-w-md" role="alert">
          <h1 className="text-xl">Your workspace couldn't be opened</h1>
          <p className="selectable mt-2 text-soft">{error}</p>
          <Button tone="primary" className="mt-5" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}

function WindowButtons() {
  const win = getCurrentWindow();
  return (
    <div className="window-buttons ml-auto">
      <button type="button" aria-label="Minimize" onClick={() => void win.minimize()}>
        <Minus size={15} />
      </button>
      <button type="button" aria-label="Maximize or restore" onClick={() => void win.toggleMaximize()}>
        <Square size={12} />
      </button>
      <button type="button" aria-label="Close" onClick={() => void win.close()}>
        <X size={16} />
      </button>
    </div>
  );
}

/** One project colours the whole window. Without one, the first three projects share it. */
function Ambient() {
  const ws = useWorkspace();
  const { video, project } = useIndex();
  const { view, projectId } = useApp();
  const id = view.name === "video" ? video.get(view.id)?.projectId : projectId;
  const color = id ? project.get(id)?.color : undefined;
  let glows: string[];
  if (color) {
    glows = [color, `oklch(from ${color} l c calc(h + 38))`, `oklch(from ${color} l c calc(h - 38))`];
  } else {
    const colors = ws.projects.filter((p) => !p.archived).map((p) => p.color);
    const [first = "#6d7480"] = colors;
    glows = [first, colors[1] ?? first, colors[2] ?? first];
  }
  const style = { "--glow-1": glows[0], "--glow-2": glows[1], "--glow-3": glows[2] };
  return <div className="ambient" style={style as CSSProperties} />;
}

function Workspace() {
  const { view, overlay } = useApp();
  useEffect(() => {
    syncDue();
    const timer = window.setInterval(syncDue, 5 * 60_000);
    return () => window.clearInterval(timer);
  }, []);
  // Coming back from Explorer or an export, the files are up to date.
  useEffect(() => {
    void loadLibrary();
    const update = () => void loadLibrary();
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, []);
  return (
    <>
      <Ambient />
      <div className="frame">
        <header className="topbar" data-tauri-drag-region>
          <div className="logo pointer-events-none">
            <img src="/icon.svg" width="28" height="28" alt="" />
            FollowMe
          </div>
          <nav className="topnav" aria-label="Pages" data-tauri-drag-region>
            {TABS.map(([name, label, Icon], i) => (
              <button
                key={name}
                type="button"
                title={`${label} (Ctrl+${i + 1})`}
                aria-label={label}
                aria-current={view.name === name || (name === "videos" && view.name === "video") ? "page" : undefined}
                onClick={() => go({ name })}
              >
                <Icon size={17} strokeWidth={2.2} />
                <span>{label}</span>
              </button>
            ))}
          </nav>
          <div className="flex items-center self-stretch">
            <IconButton label="Search (Ctrl+K)" onClick={() => openOverlay({ name: "search" })}>
              <Search size={18} strokeWidth={2.2} />
            </IconButton>
            <Button
              tone="primary"
              className="ml-2"
              title="New video or to-do (Ctrl+N)"
              onClick={() => openOverlay({ name: "create", kind: "video" })}
            >
              <Plus size={17} strokeWidth={2.5} />
              New
            </Button>
            <WindowButtons />
          </div>
        </header>
        <Rail />
        <main key={view.name === "video" ? view.id : view.name}>
          <div className="page">
            <Page view={view} />
          </div>
        </main>
      </div>
      {overlay?.name === "create" && <CreateDialog kind={overlay.kind} date={overlay.date} />}
      {overlay?.name === "search" && <SearchDialog />}
      {overlay?.name === "post" && (
        <PostDialog key={overlay.post.id} post={overlay.post} isNew={overlay.isNew} live={overlay.live} />
      )}
      {overlay?.name === "numbers" && <NumbersDialog />}
      {overlay?.name === "connect" && <ConnectDialog channelId={overlay.channelId} setup={overlay.setup} />}
    </>
  );
}

function Page({ view }: { view: View }) {
  switch (view.name) {
    case "today":
      return <TodayPage />;
    case "videos":
      return <VideosPage />;
    case "video":
      return <VideoPage id={view.id} language={view.language} />;
    case "scripts":
      return <ScriptsPage />;
    case "posts":
      return <PostsPage channelId={view.channelId} />;
    case "todos":
      return <TodosPage />;
    case "calendar":
      return <CalendarPage />;
    case "numbers":
      return <NumbersPage />;
    case "files":
      return <FilesPage />;
    case "settings":
      return <SettingsPage />;
  }
}

function Rail() {
  const ws = useWorkspace();
  const { numbersByChannel, links } = useIndex();
  const { view, projectId, format } = useApp();
  const { inScope } = filterBy(useIndex(), { projectId: null, format });
  const active = ws.videos.filter((v) => inScope(v.id) && v.stage !== "posted");

  function choose(id: string | null) {
    scopeTo(id);
    // These two pages have nothing to narrow down.
    if (view.name === "video" || view.name === "settings") go({ name: "videos" });
  }
  return (
    <aside className="rail">
      <h2 className="!mt-1.5">Projects</h2>
      <button type="button" className="rail-item" aria-pressed={projectId === null} onClick={() => choose(null)}>
        <i className="dot bg-ink" />
        All projects
        <span className="amount">{active.length || ""}</span>
      </button>
      {ws.projects
        .filter((p) => !p.archived)
        .map((p) => (
          <button
            key={p.id}
            type="button"
            className="rail-item"
            aria-pressed={projectId === p.id}
            onClick={() => choose(projectId === p.id ? null : p.id)}
          >
            <i className="dot" style={{ background: p.color }} />
            <span className="truncate">{p.name}</span>
            <span className="amount">{active.filter((v) => v.projectId === p.id).length || ""}</span>
          </button>
        ))}

      <h2 className="!mt-6">Channels</h2>
      {ws.channels
        .filter((c) => !c.archived)
        .map((c) => {
          const followers = latestFollowers(numbersByChannel.get(c.id));
          const signedOut = links.get(c.id)?.signedOut;
          const detail = signedOut ? "Sign in again" : c.login || (c.language && languageName(c.language));
          return (
            <button
              key={c.id}
              type="button"
              className="rail-item"
              title={`${PLATFORM_LABEL[c.platform]}: ${c.name}${c.login ? ` (${c.login})` : ""}`}
              aria-current={view.name === "posts" && view.channelId === c.id ? "page" : undefined}
              onClick={() => go({ name: "posts", channelId: c.id })}
            >
              <PlatformGlyph platform={c.platform} size={30} />
              <span className="min-w-0">
                <span className="block truncate leading-tight">{c.name}</span>
                {detail && <small className={clsx("truncate", signedOut && "!text-late")}>{detail}</small>}
              </span>
              {followers !== null && <span className="amount">{formatCompact(followers)}</span>}
            </button>
          );
        })}
      <button
        type="button"
        className={clsx("rail-item", "mt-auto")}
        aria-current={view.name === "settings" ? "page" : undefined}
        onClick={() => go({ name: "settings" })}
      >
        <Settings size={18} className="text-soft" />
        Settings
      </button>
    </aside>
  );
}
