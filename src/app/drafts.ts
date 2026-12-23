import { emptyScene, newId, type Post, type Script, type Todo, type Video } from "@/domain/types";
import { openOverlay } from "./store";

export const draftVideo = (projectId: string | null): Video => ({
  id: newId(),
  title: "",
  projectId,
  format: "short",
  stage: "idea",
  notes: "",
  folder: "",
  targetDate: null,
  archived: false,
});

export const draftTodo = (title: string, videoId: string | null, dueDate: string | null): Todo => ({
  id: newId(),
  title,
  videoId,
  dueDate,
  doneAt: null,
});

export const draftScript = (videoId: string, language: string, scenes = [emptyScene()]): Script => ({
  id: newId(),
  videoId,
  language,
  scenes,
});

export function newPost(video: Video, channelId: string, caption = "") {
  const post: Post = {
    id: newId(),
    videoId: video.id,
    channelId,
    status: video.stage === "posted" ? "posted" : "planned",
    publishAt: video.targetDate ? `${video.targetDate}T18:00` : null,
    title: video.title,
    caption,
    url: "",
  };
  openOverlay({ name: "post", post, isNew: true });
}
