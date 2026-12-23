import { emptyScene, type Scene } from "./types";

/** An unhurried voice-over speed. Fast Shorts run nearer 180. */
const WORDS_PER_MINUTE = 150;

export const countWords = (text: string) => text.trim().split(/\s+/u).filter(Boolean).length;
export const seconds = (words: number) => Math.round((words / WORDS_PER_MINUTE) * 60);

export function formatDuration(total: number) {
  if (total < 60) return `${total} s`;
  const rest = total % 60;
  return rest ? `${Math.floor(total / 60)} min ${rest} s` : `${total / 60} min`;
}

export const scriptWords = (scenes: Scene[]) => scenes.reduce((sum, s) => sum + countWords(s.spoken), 0);
export const sceneIsEmpty = (s: Scene) => !(s.spoken + s.visual + s.onScreen).trim();

export const spokenText = (scenes: Scene[]) =>
  scenes
    .map((s) => s.spoken.trim())
    .filter(Boolean)
    .join("\n\n");

export const fullText = (scenes: Scene[]) =>
  scenes
    .filter((s) => !sceneIsEmpty(s))
    .map((s, i) =>
      [
        `Scene ${i + 1}`,
        s.spoken.trim(),
        s.visual.trim() && `Picture: ${s.visual.trim()}`,
        s.onScreen.trim() && `On-screen text: ${s.onScreen.trim()}`,
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");

/** A blank line starts a new scene. */
export const splitScenes = (text: string): Scene[] =>
  text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((spoken) => ({ ...emptyScene(), spoken }));
