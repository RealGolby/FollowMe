import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { create } from "zustand";

import { filterBy, type Filter } from "@/domain/filter";
import { groupBy } from "@/domain/numbers";
import type {
  Channel,
  ChannelNumbers,
  Library,
  Post,
  PostNumbers,
  Project,
  Script,
  Stage,
  Todo,
  Video,
  Workspace,
} from "@/domain/types";

export type View =
  | { name: "today" | "videos" | "scripts" | "todos" | "calendar" | "numbers" | "files" | "settings" }
  | { name: "posts"; channelId?: string }
  | { name: "video"; id: string; language?: string };

export type CreateKind = "video" | "todo";
type Overlay =
  | { name: "create"; kind: CreateKind; date?: string }
  | { name: "search" }
  /** `live` opens a planned post already switched to Posted. */
  | { name: "post"; post: Post; isNew: boolean; live?: boolean }
  | { name: "numbers" }
  /** `setup` starts with the registration at the platform. */
  | { name: "connect"; channelId: string; setup?: boolean }
  | null;

interface State {
  ws: Workspace | null;
  error: string | null;
  view: View;
  back: View[];
  /** Limits every page to one project. */
  projectId: string | null;
  /** Limits every page to Shorts or long videos. */
  format: Filter["format"];
  overlay: Overlay;
  /** Channels being synced right now. */
  syncing: string[];
  /** Read from the disk, not from the workspace. */
  library: Library | null;
}

export const useApp = create<State>(() => ({
  ws: null,
  error: null,
  view: { name: "today" },
  back: [],
  projectId: null,
  format: "all",
  overlay: null,
  syncing: [],
  library: null,
}));

/** Only for components that render after the workspace has loaded. */
export const useWorkspace = () => useApp((s) => s.ws!);
const workspace = () => useApp.getState().ws!;

export const errorText = (error: unknown) =>
  typeof error === "string" ? error : error instanceof Error ? error.message : "Something went wrong.";

export function go(view: View) {
  const { view: current, back } = useApp.getState();
  if (JSON.stringify(view) === JSON.stringify(current)) return;
  useApp.setState({ view, back: [...back, current].slice(-20) });
}
export function goBack() {
  const { back } = useApp.getState();
  useApp.setState({ view: back.at(-1) ?? { name: "videos" }, back: back.slice(0, -1) });
}
export const scopeTo = (projectId: string | null) => useApp.setState({ projectId });
export const setFormat = (format: Filter["format"]) => useApp.setState({ format });
export const openOverlay = (overlay: Overlay) => useApp.setState({ overlay });
export const closeOverlay = () => useApp.setState({ overlay: null });

export async function load() {
  try {
    useApp.setState({ ws: await invoke<Workspace>("load_workspace"), error: null });
  } catch (error) {
    useApp.setState({ error: errorText(error) });
  }
}

// Writes run one after another. The screen changes at once, then takes over what was really saved.
let queue: Promise<unknown> = Promise.resolve();
let latest = 0;

export function write(command: string, args: Record<string, unknown>, optimistic?: Partial<Workspace>) {
  if (optimistic) useApp.setState({ ws: { ...workspace(), ...optimistic } });
  return enqueue(() => invoke(command, args));
}
/** Shows what a sync changed, in turn with the writes. */
export const refresh = () => enqueue(() => Promise.resolve());

function enqueue(work: () => Promise<unknown>) {
  const ticket = ++latest;
  const job = queue.then(async () => {
    let saved = true;
    try {
      await work();
    } catch (error) {
      saved = false;
      toast.error(errorText(error));
    }
    // A newer write reloads after itself, so an older result must not replace what it shows.
    const ws = await invoke<Workspace>("load_workspace");
    if (ticket === latest) useApp.setState({ ws });
    return saved;
  });
  queue = job.catch(() => undefined);
  return job.catch((error) => {
    toast.error(errorText(error));
    return false;
  });
}
export const settled = () => queue;

function upsert<T extends { id: string }>(items: T[], item: T) {
  return items.some((i) => i.id === item.id) ? items.map((i) => (i.id === item.id ? item : i)) : [item, ...items];
}
const without = <T extends { id: string }>(items: T[], id: string) => items.filter((i) => i.id !== id);

export const saveProject = (project: Project) =>
  write("save_project", { project }, { projects: upsert(workspace().projects, project) });
export const deleteProject = (id: string) => {
  if (useApp.getState().projectId === id) scopeTo(null);
  return write("delete_project", { id });
};
export const saveChannel = (channel: Channel) =>
  write("save_channel", { channel }, { channels: upsert(workspace().channels, channel) });
/** Hiding is saved, and it only changes what is shown: a hidden channel still syncs. */
export function toggleProject(project: Project) {
  if (useApp.getState().projectId === project.id) scopeTo(null);
  return saveProject({ ...project, archived: !project.archived });
}
export const toggleChannel = (channel: Channel) => saveChannel({ ...channel, archived: !channel.archived });
export function showEverything() {
  const { projects, channels } = workspace();
  setFormat("all");
  projects.filter((p) => p.archived).forEach((p) => void toggleProject(p));
  channels.filter((c) => c.archived).forEach((c) => void toggleChannel(c));
}
export const deleteChannel = (id: string) => write("delete_channel", { id });

export const saveVideo = (video: Video) =>
  write("save_video", { video }, { videos: upsert(workspace().videos, video) });
export function patchVideo(id: string, patch: Partial<Video>) {
  const video = workspace().videos.find((v) => v.id === id);
  return video ? saveVideo({ ...video, ...patch }) : Promise.resolve(false);
}
export function moveVideo(id: string, stage: Stage, before: string | null) {
  const moved = workspace().videos.find((v) => v.id === id)!;
  const videos = without(workspace().videos, id);
  const index = before ? videos.findIndex((v) => v.id === before) : videos.length;
  videos.splice(index, 0, { ...moved, stage });
  return write("move_video", { id, stage, before }, { videos });
}
export const deleteVideo = (id: string) => write("delete_video", { id }, { videos: without(workspace().videos, id) });

export const saveScript = (script: Script) => {
  const { scripts } = workspace();
  const next = scripts.some((s) => s.id === script.id)
    ? scripts.map((s) => (s.id === script.id ? script : s))
    : [...scripts, script];
  return write("save_script", { script }, { scripts: next });
};
export const deleteScript = (id: string) =>
  write("delete_script", { id }, { scripts: without(workspace().scripts, id) });

export const saveTodo = (todo: Todo) => write("save_todo", { todo }, { todos: upsert(workspace().todos, todo) });
export const deleteTodo = (id: string) => write("delete_todo", { id }, { todos: without(workspace().todos, id) });

export const savePost = (post: Post) => write("save_post", { post }, { posts: upsert(workspace().posts, post) });
export const deletePost = (id: string) => write("delete_post", { id }, { posts: without(workspace().posts, id) });

export const saveNumbers = (posts: PostNumbers[], channels: ChannelNumbers[]) =>
  write("save_numbers", { posts, channels });

/** Commands that change nothing in the workspace, such as opening a link. */
export async function act<T = void>(command: string, args?: Record<string, unknown>): Promise<T | undefined> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    toast.error(errorText(error));
    return undefined;
  }
}

export async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error("Couldn't reach the clipboard.");
  }
}

let indexed: { ws: Workspace; index: ReturnType<typeof buildIndex> } | null = null;
function buildIndex(ws: Workspace) {
  return {
    video: new Map(ws.videos.map((v) => [v.id, v])),
    project: new Map(ws.projects.map((p) => [p.id, p])),
    channel: new Map(ws.channels.map((c) => [c.id, c])),
    postsByVideo: groupBy(ws.posts, (p) => p.videoId),
    todosByVideo: groupBy(
      ws.todos.filter((t) => t.videoId),
      (t) => t.videoId!,
    ),
    scriptsByVideo: groupBy(ws.scripts, (s) => s.videoId),
    numbersByPost: groupBy(ws.postNumbers, (n) => n.postId),
    numbersByChannel: groupBy(ws.channelNumbers, (n) => n.channelId),
    links: new Map(ws.links.map((l) => [l.channelId, l])),
  };
}
export function useIndex() {
  const ws = useWorkspace();
  if (indexed?.ws !== ws) indexed = { ws, index: buildIndex(ws) };
  return indexed.index;
}

/** What the filter and the sidebar leave visible. Archived videos only show up where they are asked for. */
export function useFilter() {
  const projectId = useApp((s) => s.projectId);
  const format = useApp((s) => s.format);
  return filterBy(useIndex(), { projectId, format });
}
