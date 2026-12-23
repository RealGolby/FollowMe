import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Ellipsis,
  Plus,
  Rows3,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useAutosave } from "@/app/autosave";
import { draftScript } from "@/app/drafts";
import { copyText, deleteScript, moveVideo, saveScript, useIndex } from "@/app/store";
import {
  countWords,
  lengthLabel,
  sceneIsEmpty,
  seconds,
  splitScenes,
  spokenText,
  withoutNotes,
  written,
  type Content,
} from "@/domain/script";
import { emptyScene, languageName, LANGUAGES, newId, type Scene, type Script, type Video } from "@/domain/types";
import { ReadAndCopy } from "@/pages/reader";
import { ActionMenu, Button, Confirm, Dialog, GrowingText, IconButton } from "@/ui/kit";

export function ScriptEditor({ video, language }: { video: Video; language?: string }) {
  const { scriptsByVideo, channel, postsByVideo } = useIndex();
  const scripts = scriptsByVideo.get(video.id) ?? [];
  const [chosen, setChosen] = useState(language);
  const [deleted, setDeleted] = useState(0);
  // The language of a planned channel is the likeliest one to write in first.
  const planned = (postsByVideo.get(video.id) ?? []).map((p) => channel.get(p.channelId)?.language).find(Boolean);
  const code = chosen ?? scripts[0]?.language ?? planned ?? "cs";
  // Ready to type in, but saved only with the first words. A deleted script leaves a new page behind.
  const draft = useMemo(() => draftScript(video.id, code), [video.id, code, deleted]);
  const saved = scripts.find((s) => s.language === code);
  const active = saved ?? draft;
  const open = [...new Set([...scripts.map((s) => s.language), code])];
  const missing = Object.keys(LANGUAGES).filter((l) => !open.includes(l));

  function save(script: Script) {
    const isNew = !scripts.some((s) => s.id === script.id);
    void saveScript(script);
    if (isNew && video.stage === "idea") void moveVideo(video.id, "script", null);
  }

  return (
    <ScriptBody
      key={active.id}
      script={active}
      title={video.title}
      tabs={
        <div className="segmented" role="group" aria-label="Script language">
          {open.map((l) => (
            <button key={l} type="button" aria-pressed={l === code} onClick={() => setChosen(l)}>
              {languageName(l)}
            </button>
          ))}
          {missing.length > 0 && (
            <ActionMenu
              trigger={
                <button type="button" aria-label="Add a language" title="Add a language">
                  <Plus size={15} />
                </button>
              }
              entries={missing.map((l) => ({ label: languageName(l), icon: Plus, onSelect: () => setChosen(l) }))}
            />
          )}
        </div>
      }
      onSave={save}
      onDuplicate={missing.map((l) => ({
        label: `Duplicate as ${languageName(l)}`,
        run: ({ text, scenes }) => {
          save({ ...draftScript(video.id, l), text, scenes: scenes.map((s) => ({ ...s, id: newId() })) });
          setChosen(l);
        },
      }))}
      onDelete={
        saved &&
        (() => {
          void deleteScript(saved.id);
          setChosen(undefined);
          setDeleted(deleted + 1);
        })
      }
    />
  );
}

function ScriptBody({
  script,
  title,
  tabs,
  onSave,
  onDuplicate,
  onDelete,
}: {
  script: Script;
  title: string;
  tabs: ReactNode;
  onSave: (script: Script) => void;
  onDuplicate: { label: string; run: (content: Content) => void }[];
  onDelete?: () => void;
}) {
  const [content, setContent, flush] = useAutosave<Content>({ text: script.text, scenes: script.scenes }, (next) =>
    onSave({ ...script, ...next }),
  );
  const { text, scenes } = content;
  const [dialog, setDialog] = useState<"paste" | "delete" | null>(null);

  return (
    <section onBlur={flush}>
      <header className="mb-4 flex flex-wrap items-center gap-2">
        {tabs}
        <span className="tabular mr-auto ml-2 text-soft">{lengthLabel(content)}</span>
        <ReadAndCopy title={title} language={script.language} content={content} />
        <ActionMenu
          trigger={
            <IconButton label="Script actions">
              <Ellipsis size={18} />
            </IconButton>
          }
          entries={[
            ...(scenes.length
              ? [
                  {
                    label: "Turn into one text",
                    icon: AlignLeft,
                    onSelect: () => setContent({ text: written(content), scenes: [] }),
                  },
                  { label: "Paste a script", icon: ClipboardPaste, onSelect: () => setDialog("paste") },
                  {
                    label: "Copy with notes",
                    icon: Copy,
                    onSelect: () => void copyText(written(content), "Script"),
                  },
                ]
              : [
                  {
                    label: "Copy without notes",
                    icon: Copy,
                    onSelect: () => void copyText(spokenText(content), "Spoken text"),
                  },
                  {
                    label: "Split into scenes",
                    icon: Rows3,
                    onSelect: () => {
                      const split = splitScenes(text);
                      setContent({ text: "", scenes: split.length ? split : [emptyScene()] });
                    },
                  },
                ]),
            ...onDuplicate.map(({ label, run }) => ({ label, icon: CopyPlus, onSelect: () => run(content) })),
            ...(onDelete
              ? [null, { label: "Delete this version…", icon: Trash2, onSelect: () => setDialog("delete") }]
              : []),
          ]}
        />
      </header>
      {scenes.length ? (
        <SceneList
          scenes={scenes}
          language={script.language}
          onChange={(next) => setContent({ text: "", scenes: next })}
        />
      ) : (
        <textarea
          className="surface script-text"
          lang={script.language}
          aria-label="Script"
          placeholder="Write or paste your script. Notes in (brackets) don't count towards the length."
          value={text}
          onChange={(e) => setContent({ text: e.target.value, scenes: [] })}
        />
      )}
      {dialog === "paste" && (
        <PasteDialog
          onClose={() => setDialog(null)}
          onPaste={(added) => setContent({ text: "", scenes: [...scenes.filter((s) => !sceneIsEmpty(s)), ...added] })}
        />
      )}
      {dialog === "delete" && onDelete && (
        <Confirm
          title={`Delete the ${languageName(script.language)} script?`}
          description="Everything written in this version is deleted. Other languages stay."
          action="Delete script"
          onClose={() => setDialog(null)}
          onConfirm={onDelete}
        />
      )}
    </section>
  );
}

/** What you say, what we see and the text on screen, scene by scene. */
function SceneList({
  scenes,
  language,
  onChange,
}: {
  scenes: Scene[];
  language: string;
  onChange: (scenes: Scene[]) => void;
}) {
  const [focus, setFocus] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focus) return;
    list.current?.querySelector<HTMLElement>(`[data-scene="${focus}"] .spoken`)?.focus();
    setFocus(null);
  }, [focus]);

  const edit = (id: string, patch: Partial<Scene>) =>
    onChange(scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  function insert(index: number, scene = emptyScene()) {
    onChange([...scenes.slice(0, index), scene, ...scenes.slice(index)]);
    setFocus(scene.id);
  }
  function remove(index: number) {
    const rest = scenes.filter((_, i) => i !== index);
    onChange(rest.length ? rest : [emptyScene()]);
    setFocus(rest[Math.max(0, index - 1)]?.id ?? null);
  }
  function swap(a: number, b: number) {
    const next = [...scenes];
    [next[a], next[b]] = [next[b]!, next[a]!];
    onChange(next);
  }

  return (
    <>
      <div ref={list}>
        {scenes.map((scene, i) => {
          const count = countWords(withoutNotes(scene.spoken));
          return (
            <article key={scene.id} data-scene={scene.id} className="surface scene" aria-label={`Scene ${i + 1}`}>
              <span className="tabular pt-[3px] text-center text-[15px] font-bold text-faint">
                {i + 1}
                {count > 0 && <small className="block pt-0.5 text-[11px] font-medium">{seconds(count)} s</small>}
              </span>
              <div className="min-w-0">
                <GrowingText
                  className="spoken"
                  lang={language}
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
                    lang={language}
                    aria-label={`Scene ${i + 1}, picture`}
                    placeholder="What we see"
                    value={scene.visual}
                    onChange={(e) => edit(scene.id, { visual: e.target.value })}
                  />
                  <GrowingText
                    className="note"
                    lang={language}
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
    </>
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
