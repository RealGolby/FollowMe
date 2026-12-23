import clsx from "clsx";
import { Check, ChevronLeft, ChevronRight, Clapperboard, Plus } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";

import { go, openOverlay, patchVideo, savePost, saveTodo, useFilter, useIndex, useWorkspace } from "@/app/store";
import { dayKey, monthDays, parseDay } from "@/domain/dates";
import { FilterMenu } from "@/ui/filter-menu";
import { Button, IconButton, PlatformGlyph } from "@/ui/kit";

interface Event {
  id: string;
  day: string;
  sort: string;
  title: string;
  hint: string;
  icon: ReactNode;
  tint?: string;
  done: boolean;
  open: () => void;
  /** Missing on things that already happened. */
  move?: (day: string) => void;
}

export function CalendarPage() {
  const { videos, posts, todos } = useWorkspace();
  const { video, channel, project, postsByVideo } = useIndex();
  const { inScope, postInScope } = useFilter();
  const [month, setMonth] = useState(() => new Date());
  const [dragged, setDragged] = useState<Event | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const today = dayKey();
  const tintOf = (videoId: string | null) => project.get(video.get(videoId ?? "")?.projectId ?? "")?.color;

  const events: Event[] = [];
  for (const p of posts) {
    if (!p.publishAt || !postInScope(p)) continue;
    const { platform, name } = channel.get(p.channelId)!;
    const time = p.publishAt.slice(11);
    events.push({
      id: p.id,
      day: p.publishAt.slice(0, 10),
      sort: time,
      title: p.title || video.get(p.videoId)!.title,
      hint: `${name}, ${p.status} ${time}`,
      icon: <PlatformGlyph platform={platform} size={18} />,
      tint: tintOf(p.videoId),
      done: p.status === "posted",
      open: () => openOverlay({ name: "post", post: p, isNew: false }),
      move: p.status === "planned" ? (day) => void savePost({ ...p, publishAt: `${day}T${time}` }) : undefined,
    });
  }
  for (const v of videos) {
    // Once posts are planned, they carry the dates.
    if (!v.targetDate || !inScope(v.id) || postsByVideo.get(v.id)?.length) continue;
    events.push({
      id: v.id,
      day: v.targetDate,
      sort: "0",
      title: v.title,
      hint: "Target date",
      icon: <Clapperboard size={14} className="flex-none" />,
      tint: tintOf(v.id),
      done: v.stage === "posted",
      open: () => go({ name: "video", id: v.id }),
      move: (targetDate) => void patchVideo(v.id, { targetDate }),
    });
  }
  for (const t of todos) {
    if (!t.dueDate || !inScope(t.videoId)) continue;
    events.push({
      id: t.id,
      day: t.dueDate,
      sort: "~",
      title: t.title,
      hint: t.doneAt ? "Finished to-do" : "To-do",
      icon: <Check size={14} className="flex-none" />,
      tint: tintOf(t.videoId),
      done: !!t.doneAt,
      open: () => go(t.videoId ? { name: "video", id: t.videoId } : { name: "todos" }),
      move: (dueDate) => void saveTodo({ ...t, dueDate }),
    });
  }
  events.sort((a, b) => a.sort.localeCompare(b.sort));

  const shift = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  return (
    <>
      <header className="page-head">
        <h1>{month.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</h1>
        <FilterMenu />
        <Button onClick={() => setMonth(new Date())}>Today</Button>
        <IconButton label="Previous month" onClick={() => shift(-1)}>
          <ChevronLeft size={19} />
        </IconButton>
        <IconButton label="Next month" onClick={() => shift(1)}>
          <ChevronRight size={19} />
        </IconButton>
      </header>
      <div className="calendar">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <span key={d} className="px-2 text-[13px] text-faint">
            {d}
          </span>
        ))}
        {monthDays(month).map((date) => {
          const key = dayKey(date);
          const long = parseDay(key).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
          return (
            <section
              key={key}
              aria-label={long}
              className={clsx(
                "day",
                date.getMonth() !== month.getMonth() && "outside",
                key === today && "today",
                over === key && dragged && "over",
              )}
              onDragOver={(e) => {
                if (!dragged) return;
                e.preventDefault();
                if (over !== key) setOver(key);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged && dragged.day !== key) dragged.move?.(key);
                setDragged(null);
                setOver(null);
              }}
            >
              <div className="flex items-center justify-between">
                <span className="number tabular">{date.getDate()}</span>
                <IconButton
                  label={`Add something on ${long}`}
                  onClick={() => openOverlay({ name: "create", kind: "video", date: key })}
                >
                  <Plus size={14} />
                </IconButton>
              </div>
              {events
                .filter((e) => e.day === key)
                .map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    className={clsx("event", e.done && "done")}
                    style={{ "--tint": e.tint } as CSSProperties}
                    title={`${e.title} (${e.hint})`}
                    draggable={!!e.move}
                    onDragStart={(event) => {
                      event.dataTransfer.setData("text/plain", e.title);
                      setDragged(e);
                    }}
                    onDragEnd={() => {
                      setDragged(null);
                      setOver(null);
                    }}
                    onClick={e.open}
                  >
                    {e.icon}
                    <span className="truncate">{e.title}</span>
                  </button>
                ))}
            </section>
          );
        })}
      </div>
    </>
  );
}
