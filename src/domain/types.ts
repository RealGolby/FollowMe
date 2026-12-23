export type Platform = "youtube" | "tiktok" | "instagram" | "facebook" | "x";
export type Format = "short" | "long";
export type Stage = "idea" | "script" | "recording" | "editing" | "ready" | "posted";

export interface Project {
  id: string;
  name: string;
  color: string;
  position: number;
  archived: boolean;
}

export interface Channel {
  id: string;
  platform: Platform;
  name: string;
  /** The account used to sign in. One Google account can own several YouTube channels. */
  login: string;
  language: string;
  url: string;
  position: number;
  archived: boolean;
}

export interface Video {
  id: string;
  title: string;
  projectId: string | null;
  format: Format;
  stage: Stage;
  notes: string;
  folder: string;
  targetDate: string | null;
  archived: boolean;
  position?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface Scene {
  id: string;
  spoken: string;
  visual: string;
  onScreen: string;
}

export interface Script {
  id: string;
  videoId: string;
  language: string;
  updatedAt?: string;
  text: string;
  /** Empty unless the script was split into scenes. Then they hold everything. */
  scenes: Scene[];
}

export interface Todo {
  id: string;
  title: string;
  videoId: string | null;
  dueDate: string | null;
  doneAt: string | null;
  createdAt?: string;
}

export interface Post {
  id: string;
  videoId: string;
  channelId: string;
  status: "planned" | "posted";
  /** Local time, YYYY-MM-DDTHH:MM. The plan while planned, the real time once posted. */
  publishAt: string | null;
  title: string;
  caption: string;
  url: string;
  createdAt?: string;
  /** The video on the platform, set by a sync. */
  externalId?: string;
  /** Linked, but no longer on the platform. */
  missing?: boolean;
}

/** A channel that syncs with its platform. */
export interface Link {
  channelId: string;
  /** The channel's name on the platform. */
  title: string;
  projectId: string | null;
  syncedAt: string | null;
  error: string;
  signedOut: boolean;
}

export interface Metrics {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  followersGained: number | null;
  watchHours: number | null;
  avgWatched: number | null;
  clickRate: number | null;
}

export interface PostNumbers extends Metrics {
  postId: string;
  day: string;
}

export interface ChannelNumbers {
  channelId: string;
  day: string;
  followers: number;
}

/** A finished video in one of the folders on this PC. */
export interface VideoFile {
  path: string;
  size: number;
  modified: string;
  videoId: string | null;
}

export interface Library {
  /** `found` is false while a drive is unplugged, for example. */
  folders: { path: string; found: boolean }[];
  /** Newest first. */
  files: VideoFile[];
}

export interface Workspace {
  dataDir: string;
  projects: Project[];
  channels: Channel[];
  videos: Video[];
  scripts: Script[];
  todos: Todo[];
  posts: Post[];
  postNumbers: PostNumbers[];
  channelNumbers: ChannelNumbers[];
  links: Link[];
}

export interface BackupFile {
  name: string;
  createdAt: string;
  size: number;
}

export const STAGES: Stage[] = ["idea", "script", "recording", "editing", "ready", "posted"];
export const STAGE_LABEL: Record<Stage, string> = {
  idea: "Ideas",
  script: "Script",
  recording: "Recording",
  editing: "Editing",
  ready: "Ready",
  posted: "Posted",
};

export const PLATFORMS: Platform[] = ["youtube", "tiktok", "instagram", "facebook", "x"];
export const PLATFORM_LABEL: Record<Platform, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  x: "X",
};

/** Platforms that fill in their own posts and numbers once a channel is connected. */
export const CONNECTABLE: Platform[] = ["youtube", "tiktok", "instagram"];

export const FORMAT_LABEL: Record<Format, string> = { short: "Short", long: "Long" };

export const LANGUAGES: Record<string, string> = {
  cs: "Czech",
  en: "English",
  sk: "Slovak",
  de: "German",
  pl: "Polish",
};
export const languageName = (code: string) => LANGUAGES[code] ?? code;

export const newId = () => crypto.randomUUID();
export const emptyScene = (): Scene => ({ id: newId(), spoken: "", visual: "", onScreen: "" });
