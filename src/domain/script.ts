import { emptyScene, type Scene, type Script } from "./types";

/** A script is one text. Only when it was split into scenes, those hold everything and the text is empty. */
export type Content = Pick<Script, "text" | "scenes">;

/** An unhurried voice-over speed. Fast Shorts run nearer 180. */
const WORDS_PER_MINUTE = 150;

export const countWords = (text: string) => text.trim().split(/\s+/u).filter(Boolean).length;
export const seconds = (words: number) => Math.round((words / WORDS_PER_MINUTE) * 60);

export function formatDuration(total: number) {
  if (total < 60) return `${total} s`;
  const rest = total % 60;
  return rest ? `${Math.floor(total / 60)} min ${rest} s` : `${total / 60} min`;
}

/** A note inside a script, like "(cut)" or "[big text]". It stays on one line and isn't read aloud. */
export const NOTE = /(\([^()\n]*\)|\[[^[\]\n]*\])/;
const NOTE_LINES = new RegExp(`^[ \\t]*(?:${NOTE.source}[ \\t]*)+(?:\\n|$)`, "gm");
const NOTES = new RegExp(`[ \\t]*${NOTE.source}`, "g");

export const withoutNotes = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(NOTE_LINES, "")
    .replace(NOTES, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export const sceneIsEmpty = (s: Scene) => !(s.spoken + s.visual + s.onScreen).trim();

/** Everything as one text. Scenes are parted by a blank line, with their notes in brackets. */
export const written = ({ text, scenes }: Content) =>
  scenes.length
    ? scenes
        .filter((s) => !sceneIsEmpty(s))
        .map((s) =>
          [s.spoken.trim(), s.visual.trim() && `(${s.visual.trim()})`, s.onScreen.trim() && `[${s.onScreen.trim()}]`]
            .filter(Boolean)
            .join("\n"),
        )
        .join("\n\n")
    : text.trim();

/** Only what you say. */
export const spokenText = ({ text, scenes }: Content) =>
  scenes.length
    ? scenes
        .map((s) => withoutNotes(s.spoken))
        .filter(Boolean)
        .join("\n\n")
    : withoutNotes(text);

export const scriptWords = (content: Content) => countWords(spokenText(content));

export function lengthLabel(content: Content) {
  const words = scriptWords(content);
  return `${words} ${words === 1 ? "word" : "words"}, about ${formatDuration(seconds(words))}`;
}

/** A blank line starts a new scene. */
export const splitScenes = (text: string): Scene[] =>
  text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((spoken) => ({ ...emptyScene(), spoken }));
