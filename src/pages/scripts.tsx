import clsx from "clsx";
import { BookOpen, Copy, Pencil } from "lucide-react";
import { useState } from "react";

import { copyText, go, useIndex, useInScope, useWorkspace } from "@/app/store";
import { formatDay } from "@/domain/dates";
import { formatDuration, fullText, sceneIsEmpty, scriptWords, seconds, spokenText } from "@/domain/script";
import { languageName } from "@/domain/types";
import { Reader } from "@/pages/reader";
import { Button, Empty, ProjectChip, Segmented } from "@/ui/kit";

export function ScriptsPage() {
  const { scripts } = useWorkspace();
  const { video, project } = useIndex();
  const inScope = useInScope();
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reading, setReading] = useState(false);

  const mine = scripts
    .filter((s) => inScope(s.videoId))
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  const languages = [...new Set(mine.map((s) => s.language))];
  const needle = query.trim().toLowerCase();
  const shown = mine.filter(
    (s) =>
      (language === "all" || s.language === language) &&
      `${video.get(s.videoId)!.title}\n${fullText(s.scenes)}`.toLowerCase().includes(needle),
  );
  const selected = shown.find((s) => s.id === selectedId) ?? shown[0];
  const words = selected ? scriptWords(selected.scenes) : 0;
  const title = selected ? video.get(selected.videoId)!.title : "";

  return (
    <>
      <header className="page-head">
        <h1>Scripts</h1>
        {languages.length > 1 && (
          <Segmented
            label="Language"
            value={language}
            onChange={setLanguage}
            options={[["all", "All"], ...languages.map((l): [string, string] => [l, languageName(l)])]}
          />
        )}
        <input
          className="input !w-64"
          type="search"
          placeholder="Search inside scripts"
          aria-label="Search scripts"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </header>
      {!selected ? (
        <Empty
          title={needle ? "No script contains that" : "No scripts yet"}
          action={!needle && <Button onClick={() => go({ name: "videos" })}>Go to videos</Button>}
        >
          {needle
            ? "Try a shorter word."
            : "Open a video and start writing. Every script shows up here, ready to read or copy."}
        </Empty>
      ) : (
        <div className="scripts-layout">
          <div role="listbox" aria-label="Scripts" className="pr-1">
            {shown.map((s) => {
              const source = video.get(s.videoId)!;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="option"
                  aria-selected={s === selected}
                  className={clsx(
                    "mb-1 block w-full rounded-xl p-3.5 text-left",
                    s === selected ? "bg-fill-2" : "hover:bg-fill",
                  )}
                  onClick={() => setSelectedId(s.id)}
                  onDoubleClick={() => go({ name: "video", id: s.videoId, language: s.language })}
                >
                  <span className="block leading-snug font-semibold">{source.title}</span>
                  <span className="mt-1 line-clamp-2 text-[13px] text-soft">
                    {spokenText(s.scenes) || "Empty script"}
                  </span>
                  <span className="mt-2 flex gap-3">
                    <ProjectChip project={project.get(source.projectId ?? "")} />
                    <span className="chip text-faint">{languageName(s.language)}</span>
                    <span className="chip ml-auto text-faint">{s.updatedAt && formatDay(s.updatedAt)}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <article className="surface px-9 py-7">
            <header className="mb-6 flex flex-wrap items-center gap-2">
              <span className="tabular mr-auto text-soft">
                {languageName(selected.language)}, {words} words, about {formatDuration(seconds(words))}
              </span>
              <Button small disabled={!words} onClick={() => setReading(true)}>
                <BookOpen size={15} />
                Read
              </Button>
              <Button
                small
                disabled={!words}
                onClick={() => void copyText(spokenText(selected.scenes), "Spoken lines")}
              >
                <Copy size={15} />
                Copy lines
              </Button>
              <Button
                small
                tone="primary"
                onClick={() => go({ name: "video", id: selected.videoId, language: selected.language })}
              >
                <Pencil size={14} />
                Edit
              </Button>
            </header>
            <h2 className="mb-6 max-w-[34ch] text-2xl leading-tight tracking-tight">{title}</h2>
            <div className="selectable max-w-[68ch]" lang={selected.language}>
              {selected.scenes
                .filter((s) => !sceneIsEmpty(s))
                .map((s) => (
                  <section key={s.id} className="mb-6">
                    <p className="text-[17px] leading-relaxed whitespace-pre-wrap">{s.spoken}</p>
                    {s.visual && <p className="mt-1 text-[13px] text-faint">We see: {s.visual}</p>}
                    {s.onScreen && <p className="mt-1 text-[13px] text-faint">On screen: {s.onScreen}</p>}
                  </section>
                ))}
            </div>
          </article>
        </div>
      )}
      {reading && selected && (
        <Reader title={title} language={selected.language} scenes={selected.scenes} onClose={() => setReading(false)} />
      )}
    </>
  );
}
