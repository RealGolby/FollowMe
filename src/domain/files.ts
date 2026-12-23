import type { Post, Video, VideoFile } from "./types";

export const fileName = (path: string) => path.split(/[\\/]/).at(-1)!;
export const baseName = (path: string) => fileName(path).replace(/\.[^.]+$/, "");

/** Titles of Shorts end in a row of hashtags, which hide what matters in a narrow card. */
export const withoutHashtags = (title: string) => title.replace(/#[^\s#]+/g, " ").replace(/\s+/g, " ").trim() || title;

export function formatSize(bytes: number) {
  const mb = bytes / 1024 ** 2;
  if (mb >= 1000) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export function formatLength(seconds: number) {
  const whole = Math.round(seconds);
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, String(whole % 60).padStart(2, "0")];
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** A video is usually uploaded minutes after it was exported, a scheduled one some hours later. */
const LONGEST_WAIT = 12 * 60;

/** Finds the likely video of each file by time: the upload that came right after it was finished. */
export function suggestVideos(files: VideoFile[], posts: Post[], videos: Video[]) {
  const taken = new Set(files.map((f) => f.videoId));
  const uploads = new Map<string, string>();
  for (const { status, publishAt, videoId } of posts) {
    if (status !== "posted" || !publishAt || taken.has(videoId)) continue;
    const first = uploads.get(videoId);
    if (!first || publishAt < first) uploads.set(videoId, publishAt);
  }
  const known = new Set(videos.map((v) => v.id));
  const pairs = files
    .filter((f) => !f.videoId)
    .flatMap((file) =>
      [...uploads]
        .filter(([id]) => known.has(id))
        // Uploads are known to the minute, so the seconds of the file don't count either.
        .map(([id, at]) => ({ file, id, wait: (Date.parse(at) - Date.parse(file.modified.slice(0, 16))) / 60_000 }))
        .filter(({ wait }) => wait >= 0 && wait <= LONGEST_WAIT),
    )
    .sort((a, b) => a.wait - b.wait);
  const found = new Map<string, string>();
  const used = new Set<string>();
  for (const { file, id } of pairs) {
    if (found.has(file.path) || used.has(id)) continue;
    found.set(file.path, id);
    used.add(id);
  }
  return found;
}
