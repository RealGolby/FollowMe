import { BookOpen, ClipboardPaste, Copy, CopyPlus, Ellipsis, Plus, Trash2, ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useAutosave } from "@/app/autosave";
import { draftScript } from "@/app/drafts";
import { copyText, deleteScript, moveVideo, saveScript, useIndex } from "@/app/store";
import {
  countWords,
  formatDuration,
  fullText,
  sceneIsEmpty,
  scriptWords,
  seconds,
  splitScenes,
  spokenText,
} from "@/domain/script";
import { emptyScene, languageName, LANGUAGES, newId, type Scene, type Script, type Video } from "@/domain/types";
import { Reader } from "@/pages/reader";
import { ActionMenu, Button, Confirm, Dialog, GrowingText, IconButton } from "@/ui/kit";

export function ScriptEditor({ video, language }: { video: Video; language?: string }) {
  const { scriptsByVideo, channel, postsByVideo } = useIndex();
  const scripts = scriptsByVideo.get(video.id) ?? [];
  const [chosen, setChosen] = useState(language);
  const active = scripts.find((s) => s.language === chosen) ?? scripts[0];
  const missing = Object.keys(LANGUAGES).filter((code) => !scripts.some((s) => s.language === code));
  // The language of a planned channel is the likeliest one to write in first.
  const planned = (postsByVideo.get(video.id) ?? []).map((p) => channel.get(p.channelId)?.language).filter(Boolean);
  const first = [...new Set([...planned, "cs", "en"])].slice(0, 2) as string[];

  function start(code: string) {
    void saveScript(draftScript(video.id, code));
    if (video.stage === "idea") void moveVideo(video.id, "script", null);
    setChosen(code);
  }

  if (!active) {
    return (
      <section className="surface px-7 py-9">
        <h2 className="text-lg">Start the script</h2>
        <p className="mt-1 max-w-md text-soft">
          Write it scene by scene: what you say, what we see and the text on screen. You can add another language later.
        </p>
        <div className="mt-5 flex gap-2">
          {first.map((code, i) => (
            <Button key={code} tone={i === 0 ? "primary" : undefined} onClick={() => start(code)}>
              Write in {languageName(code)}
            </Button>
          ))}
        </div>
      </section>
    );
  }
  return (
    <ScriptBody
      key={active.id}
      script={active}
      title={video.title}
      tabs={
        <div className="segmented" role="group" aria-label="Script language">
          {scripts.map((s) => (
            <button key={s.id} type="button" aria-pressed={s === active} onClick={() => setChosen(s.language)}>
              {languageName(s.language)}
            </button>
          ))}
          {missing.length > 0 && (
            <ActionMenu
              trigger={
                <button type="button" aria-label="Add a language" title="Add a language">
                  <Plus size={15} />
                </button>
              }
              entries={missing.map((code) => ({ label: languageName(code), icon: Plus, onSelect: () => start(code) }))}
            />
          )}
        </div>
      }
      onCopyTo={missing.map((code) => ({
        code,
        run: (scenes: Scene[]) => {
          void saveScript(
            draftScript(
              video.id,
              code,
              scenes.map((s) => ({ ...s, id: newId() })),
            ),
          );
          setChosen(code);
        },
      }))}
    />
  );
}

function ScriptBody({
  script,
  title,
  tabs,
  onCopyTo,
}: {
  script: Script;
  title: string;
  tabs: React.ReactNode;
  onCopyTo: { code: string; run: (scenes: Scene[]) => void }[];
}) {
  const [scenes, setScenes, flush] = useAutosave(
    script.scenes.length ? script.scenes : [emptyScene()],
    (next) => void saveScript({ ...script, scenes: next }),
  );
  const [focus, setFocus] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"read" | "paste" | "delete" | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const words = scriptWords(scenes);

  useEffect(() => {
    if (!focus) return;
    list.current?.querySelector<HTMLElement>(`[data-scene="${focus}"] .spoken`)?.focus();
    setFocus(null);
  }, [focus]);

  const edit = (id: string, patch: Partial<Scene>) =>
    setScenes(scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  function insert(index: number, scene = emptyScene()) {
    setScenes([...scenes.slice(0, index), scene, ...scenes.slice(index)]);
    setFocus(scene.id);
  }
  function remove(index: number) {
    const rest = scenes.filter((_, i) => i !== index);
    setScenes(rest.length ? rest : [emptyScene()]);
    setFocus(rest[Math.max(0, index - 1)]?.id ?? null);
  }
  function swap(a: number, b: number) {
    const next = [...scenes];
    [next[a], next[b]] = [next[b]!, next[a]!];
    setScenes(next);
  }

  return (
    <section onBlur={flush}>
      <header className="mb-4 flex flex-wrap items-center gap-2">
        {tabs}
        <span className="tabular mr-auto ml-2 text-soft">
          {words} {words === 1 ? "word" : "words"}, about {formatDuration(seconds(words))}
        </span>
        <Button small disabled={!words} onClick={() => setDialog("read")}>
          <BookOpen size={15} />
          Read
        </Button>
        <Button small disabled={!words} onClick={() => void copyText(spokenText(scenes), "Spoken lines")}>
          <Copy size={15} />
          Copy lines
        </Button>
        <ActionMenu
          trigger={
            <IconButton label="Script actions">
              <Ellipsis size={18} />
            </IconButton>
          }
          entries={[
            { label: "Paste a script", icon: ClipboardPaste, onSelect: () => setDialog("paste") },
            {
              label: "Copy with scene notes",
              icon: Copy,
              onSelect: () => void copyText(`${title}\n\n${fullText(scenes)}`, "Script"),
            },
            ...onCopyTo.map(({ code, run }) => ({
              label: `Duplicate as ${languageName(code)}`,
              icon: CopyPlus,
              onSelect: () => run(scenes),
            })),
            null,
            { label: "Delete this version…", icon: Trash2, onSelect: () => setDialog("delete") },
          ]}
        />
      </header>
      <div ref={list}>
        {scenes.map((scene, i) => {
          const count = countWords(scene.spoken);
          return (
            <article key={scene.id} data-scene={scene.id} className="surface scene" aria-label={`Scene ${i + 1}`}>
              <span className="tabular pt-[3px] text-center text-[15px] font-bold text-faint">
                {i + 1}
                {count > 0 && <small className="block pt-0.5 text-[11px] font-medium">{seconds(count)} s</small>}
              </span>
              <div className="min-w-0">
                <GrowingText
                  className="spoken"
                  lang={script.language}
                  aria-label={`Scene ${i + 1}, spoken`}
                  placeholder={i === 0 ? "The hook. What do you say in the first three seconds?" : "What do you say?"}
                  value={scene.spoken}
                  onChange={(e) => edit(scene.id, { spoken: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && e.ctrlKey) {
                      e.preventDefault();
                      insert(i + 1);
                    } else if (e.key === "Backspace" && sceneIsEmpty(scene) && scenes.length > 1) {
                      e.preventDefault();
                      remove(i);
                    }
                  }}
                />
                <div className="mt-2.5 grid grid-cols-2 gap-2">
                  <GrowingText
                    className="note"
                    lang={script.language}
                    aria-label={`Scene ${i + 1}, picture`}
                    placeholder="What we see"
                    value={scene.visual}
                    onChange={(e) => edit(scene.id, { visual: e.target.value })}
                  />
                  <GrowingText
                    className="note"
                    lang={script.language}
                    aria-label={`Scene ${i + 1}, on-screen text`}
                    placeholder="Text on screen"
                    value={scene.onScreen}
                    onChange={(e) => edit(scene.id, { onScreen: e.target.value })}
                  />
                </div>
                <div className="scene-tools reveal">
                  <IconButton label="Move up" disabled={i === 0} onClick={() => swap(i, i - 1)}>
                    <ArrowUp size={15} />
                  </IconButton>
                  <IconButton label="Move down" disabled={i === scenes.length - 1} onClick={() => swap(i, i + 1)}>
                    <ArrowDown size={15} />
                  </IconButton>
                  <IconButton label="Add a scene below (Ctrl+Enter)" onClick={() => insert(i + 1)}>
                    <Plus size={15} />
                  </IconButton>
                  <IconButton label="Delete scene" onClick={() => remove(i)}>
                    <Trash2 size={15} />
                  </IconButton>
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <Button tone="quiet" className="mt-2" onClick={() => insert(scenes.length)}>
        <Plus size={16} />
        Add a scene
      </Button>
      {dialog === "read" && (
        <Reader title={title} language={script.language} scenes={scenes} onClose={() => setDialog(null)} />
      )}
      {dialog === "paste" && (
        <PasteDialog
          onClose={() => setDialog(null)}
          onPaste={(added) => setScenes([...scenes.filter((s) => !sceneIsEmpty(s)), ...added])}
        />
      )}
      {dialog === "delete" && (
        <Confirm
          title={`Delete the ${languageName(script.language)} script?`}
          description="Every scene in this version is deleted. Other languages stay."
          action="Delete script"
          onClose={() => setDialog(null)}
          onConfirm={() => void deleteScript(script.id)}
        />
      )}
    </section>
  );
}

function PasteDialog({ onPaste, onClose }: { onPaste: (scenes: Scene[]) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const scenes = splitScenes(text);
  return (
    <Dialog
      title="Paste a script"
      description="Each paragraph with a blank line after it becomes its own scene."
      width={640}
      locked={!!text}
      onClose={onClose}
    >
      <textarea
        autoFocus
        className="input h-72 leading-relaxed"
        aria-label="Script text"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="mt-4 flex justify-end">
        <Button
          tone="primary"
          disabled={!scenes.length}
          onClick={() => {
            onPaste(scenes);
            onClose();
          }}
        >
          {scenes.length ? `Add ${scenes.length} ${scenes.length === 1 ? "scene" : "scenes"}` : "Add scenes"}
        </Button>
      </div>
    </Dialog>
  );
}
