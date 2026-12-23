import type { Channel, Post, Project, Video, YoutubeLink } from "./types";

const HOUR = 3_600_000;

/** Once an hour is plenty: views move slowly and Google limits how often an app may ask. */
export function isDue(link: YoutubeLink, tried = 0, now = Date.now()) {
  if (link.signedOut || now - tried < HOUR) return false;
  return !link.syncedAt || now - new Date(link.syncedAt).getTime() >= HOUR;
}

/** Where a channel's videos most likely belong: where its posts already are, else the project in the same place. */
export function suggestProject(
  channel: Channel,
  { channels, projects, posts, videos }: { channels: Channel[]; projects: Project[]; posts: Post[]; videos: Video[] },
): string | null {
  const project = new Map(videos.map((v) => [v.id, v.projectId]));
  const uses = new Map<string, number>();
  for (const post of posts) {
    const id = post.channelId === channel.id && project.get(post.videoId);
    if (id) uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  const most = [...uses].sort((a, b) => b[1] - a[1])[0]?.[0];
  const same = projects.find((p) => p.name.toLowerCase() === channel.name.toLowerCase())?.id;
  const place = channels.filter((c) => c.platform === "youtube").findIndex((c) => c.id === channel.id);
  return most ?? same ?? projects[place]?.id ?? null;
}
