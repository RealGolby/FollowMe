import type { Channel, Format, Post, Project, Video } from "./types";

export interface Filter {
  /** The project picked in the sidebar. */
  projectId: string | null;
  format: Format | "all";
}

interface Index {
  video: Map<string, Video>;
  project: Map<string, Project>;
  channel: Map<string, Channel>;
  postsByVideo: Map<string, Post[]>;
}

/** Decides what every page shows. Hidden projects and channels take their videos and posts with them. */
export function filterBy({ video, project, channel, postsByVideo }: Index, { projectId, format }: Filter) {
  const onHiddenChannel = (p: Post) => !!channel.get(p.channelId)?.archived;

  /** Archived videos count too, for the page that lists them. */
  function matches(v: Video) {
    if (projectId !== null && v.projectId !== projectId) return false;
    if (format !== "all" && v.format !== format) return false;
    if (project.get(v.projectId ?? "")?.archived) return false;
    // A video that is also on a visible channel, or on none yet, stays.
    const posts = postsByVideo.get(v.id) ?? [];
    return !posts.length || !posts.every(onHiddenChannel);
  }
  /** Things without a video, such as a general to-do, belong to no project or format. */
  function inScope(videoId: string | null) {
    if (!videoId) return projectId === null && format === "all";
    const found = video.get(videoId);
    return !!found && !found.archived && matches(found);
  }
  return { matches, inScope, postInScope: (p: Post) => !onHiddenChannel(p) && inScope(p.videoId) };
}
