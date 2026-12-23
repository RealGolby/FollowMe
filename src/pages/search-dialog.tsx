import clsx from "clsx";
import { Clapperboard, ListTodo, ScrollText, Search } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useState, type ReactNode } from "react";

import { closeOverlay, go, openOverlay, useIndex, useWorkspace } from "@/app/store";
import { languageName, STAGE_LABEL, type Script } from "@/domain/types";
import { PlatformGlyph } from "@/ui/kit";

interface Hit {
  key: string;
  icon: ReactNode;
  title: string;
  detail: string;
  open: () => void;
}

const words = (script: Script) =>
  script.scenes.flatMap((s) => [s.spoken, s.visual, s.onScreen].filter((t) => t.trim())).join(" ");

/** The words around the match, so a script hit shows why it was found. */
function around(text: string, needle: string) {
  const flat = text.replace(/\s+/g, " ");
  const at = flat.toLowerCase().indexOf(needle);
  if (at < 0) return flat.slice(0, 90);
  const start = Math.max(0, at - 30);
  return (start ? "…" : "") + flat.slice(start, start + 100);
}

export function SearchDialog() {
  const { videos, scripts, posts, todos } = useWorkspace();
  const { video, channel } = useIndex();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const needle = query.trim().toLowerCase();
  const has = (...texts: string[]) => texts.some((t) => t.toLowerCase().includes(needle));

  const hits: Hit[] = needle
    ? [
        ...videos
          .filter((v) => has(v.title, v.notes))
          .map((v) => ({
            key: v.id,
            icon: <Clapperboard size={18} />,
            title: v.title,
            detail: v.archived ? "Archived video" : `Video, ${STAGE_LABEL[v.stage].toLowerCase()}`,
            open: () => go({ name: "video", id: v.id }),
          })),
        ...scripts
          .filter((s) => has(words(s)))
          .map((s) => ({
            key: s.id,
            icon: <ScrollText size={18} />,
            title: `${video.get(s.videoId)!.title} (${languageName(s.language)})`,
            detail: around(words(s), needle),
            open: () => go({ name: "video", id: s.videoId, language: s.language }),
          })),
        ...posts
          .filter((p) => has(p.title, p.caption))
          .map((p) => ({
            key: p.id,
            icon: <PlatformGlyph platform={channel.get(p.channelId)!.platform} size={24} />,
            title: p.title || video.get(p.videoId)!.title,
            detail: `Post on ${channel.get(p.channelId)!.name}`,
            open: () => openOverlay({ name: "post", post: p, isNew: false }),
          })),
        ...todos
          .filter((t) => has(t.title))
          .map((t) => ({
            key: t.id,
            icon: <ListTodo size={18} />,
            title: t.title,
            detail: t.doneAt ? "Finished to-do" : "To-do",
            open: () => go(t.videoId ? { name: "video", id: t.videoId } : { name: "todos" }),
          })),
      ].slice(0, 30)
    : [];

  function open(hit: Hit | undefined) {
    if (!hit) return;
    closeOverlay();
    hit.open();
  }
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => !o && closeOverlay()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-backdrop" />
        <DialogPrimitive.Content className="dialog search" aria-describedby={undefined}>
          <DialogPrimitive.Title className="sr-only">Search</DialogPrimitive.Title>
          <div className="flex items-center gap-3 px-3.5">
            <Search size={19} className="flex-none text-faint" />
            <input
              autoFocus
              className="h-13 w-full bg-transparent text-[17px] outline-none"
              placeholder="Search videos, scripts, posts and to-dos"
              aria-label="Search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                if (step) {
                  e.preventDefault();
                  const next = Math.min(hits.length - 1, Math.max(0, active + step));
                  setActive(next);
                  document.getElementById(`hit-${next}`)?.scrollIntoView({ block: "nearest" });
                }
                if (e.key === "Enter") open(hits[active]);
              }}
            />
          </div>
          {needle && (
            <div className="mt-1 max-h-[52vh] overflow-y-auto border-t border-line pt-2">
              {!hits.length && <p className="px-3.5 py-5 text-soft">Nothing found for “{query.trim()}”.</p>}
              {hits.map((hit, i) => (
                <button
                  key={hit.key}
                  id={`hit-${i}`}
                  type="button"
                  className={clsx(
                    "flex w-full items-center gap-3.5 rounded-xl px-3.5 py-2.5 text-left",
                    i === active && "bg-fill-2",
                  )}
                  onMouseMove={() => setActive(i)}
                  onClick={() => open(hit)}
                >
                  <span className="grid w-6 flex-none place-items-center text-soft">{hit.icon}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{hit.title}</span>
                    <span className="block truncate text-[13px] text-faint">{hit.detail}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
