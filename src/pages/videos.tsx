import clsx from "clsx";
import { Clock, ListTodo, Plus, ScrollText } from "lucide-react";
import { useState } from "react";

import { draftVideo } from "@/app/drafts";
import { go, moveVideo, saveVideo, useApp, useIndex, useWorkspace } from "@/app/store";
import { dayKey, formatDay } from "@/domain/dates";
import { formatDuration, scriptWords, seconds } from "@/domain/script";
import { FORMAT_LABEL, STAGE_LABEL, STAGES, type Format, type Stage, type Video } from "@/domain/types";
import { Button, IconButton, PlatformGlyph, ProjectChip, Segmented } from "@/ui/kit";

/** Posted grows forever, so it starts with the newest ones. */
const FIRST_POSTED = 20;

export function VideosPage() {
  const { videos, projects } = useWorkspace();
  const projectId = useApp((s) => s.projectId);
  const [format, setFormat] = useState<Format | "all">("all");
  const [showArchived, setShowArchived] = useState(false);
  const [allPosted, setAllPosted] = useState(false);
  const [adding, setAdding] = useState<Stage | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [target, setTarget] = useState<{ stage: Stage; before: string | null } | null>(null);

  const inProject = videos.filter((v) => projectId === null || v.projectId === projectId);
  const archived = inProject.filter((v) => v.archived);
  const shown = (showArchived ? archived : inProject.filter((v) => !v.archived)).filter(
    (v) => format === "all" || v.format === format,
  );

  function drop() {
    if (dragged && target && target.before !== dragged) void moveVideo(dragged, target.stage, target.before);
    setDragged(null);
    setTarget(null);
  }

  return (
    <>
      <header className="page-head">
        <h1>{projects.find((p) => p.id === projectId)?.name ?? "Videos"}</h1>
        {(archived.length > 0 || showArchived) && (
          <Button tone="quiet" aria-pressed={showArchived} onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? "Back to the board" : `Archived (${archived.length})`}
          </Button>
        )}
        <Segmented
          label="Format"
          value={format}
          onChange={setFormat}
          options={[
            ["all", "All"],
            ["short", "Shorts"],
            ["long", "Long videos"],
          ]}
        />
      </header>
      <div className="board">
        {STAGES.map((stage) => {
          const all = shown.filter((v) => v.stage === stage);
          const cards = stage === "posted" && !allPosted ? all.slice(0, FIRST_POSTED) : all;
          const hidden = all[cards.length]?.id ?? null;
          return (
            <section
              key={stage}
              className={clsx("column", target?.stage === stage && "over")}
              aria-label={STAGE_LABEL[stage]}
              onDragOver={(event) => {
                if (!dragged) return;
                event.preventDefault();
                // The card under the pointer, or the next one when past its middle.
                const elements = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-video]")];
                const next = elements.find((el) => {
                  const box = el.getBoundingClientRect();
                  return event.clientY < box.top + box.height / 2;
                });
                const before = next?.dataset.video ?? hidden;
                if (target?.stage !== stage || target.before !== before) setTarget({ stage, before });
              }}
              onDrop={(event) => {
                event.preventDefault();
                drop();
              }}
            >
              <header className="flex items-center gap-2 px-1 pb-1">
                <h2 className="text-[15px]">{STAGE_LABEL[stage]}</h2>
                <span className="tabular text-faint">{all.length || ""}</span>
                {!showArchived && (
                  <IconButton
                    label={`Add to ${STAGE_LABEL[stage]}`}
                    className="ml-auto"
                    onClick={() => setAdding(stage)}
                  >
                    <Plus size={16} />
                  </IconButton>
                )}
              </header>
              {adding === stage && (
                <QuickAdd
                  onClose={() => setAdding(null)}
                  onAdd={(title) =>
                    void saveVideo({
                      ...draftVideo(projectId),
                      title,
                      stage,
                      format: format === "all" ? "short" : format,
                    })
                  }
                />
              )}
              {cards.map((video) => (
                <VideoCard
                  key={video.id}
                  video={video}
                  className={clsx(
                    dragged === video.id && "dragging",
                    target?.before === video.id && dragged !== video.id && "before",
                  )}
                  onDragStart={() => setDragged(video.id)}
                  onDragEnd={() => {
                    setDragged(null);
                    setTarget(null);
                  }}
                />
              ))}
              {hidden && (
                <Button tone="quiet" small onClick={() => setAllPosted(true)}>
                  Show {all.length - cards.length} older
                </Button>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}

function QuickAdd({ onAdd, onClose }: { onAdd: (title: string) => void; onClose: () => void }) {
  const [title, setTitle] = useState("");
  return (
    <input
      autoFocus
      className="input"
      placeholder="Title, then Enter"
      aria-label="Title of the new video"
      maxLength={300}
      value={title}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={() => {
        if (title.trim()) onAdd(title);
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
        if (e.key !== "Enter" || !title.trim()) return;
        onAdd(title);
        setTitle("");
      }}
    />
  );
}

export function VideoCard({
  video,
  className,
  ...drag
}: {
  video: Video;
  className?: string;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}) {
  const { project, channel, postsByVideo, todosByVideo, scriptsByVideo } = useIndex();
  const posts = postsByVideo.get(video.id) ?? [];
  const todos = todosByVideo.get(video.id) ?? [];
  const words = Math.max(0, ...(scriptsByVideo.get(video.id) ?? []).map((s) => scriptWords(s.scenes)));
  const late = video.targetDate && video.stage !== "posted" && video.targetDate < dayKey();
  return (
    <button
      type="button"
      data-video={video.id}
      className={clsx("card", className)}
      draggable={!!drag.onDragStart}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", video.title);
        event.dataTransfer.effectAllowed = "move";
        drag.onDragStart?.();
      }}
      onDragEnd={drag.onDragEnd}
      onClick={() => go({ name: "video", id: video.id })}
    >
      <h3>{video.title}</h3>
      <span className="mt-2 flex items-center gap-x-3">
        <ProjectChip project={project.get(video.projectId ?? "")} />
        <span className="chip text-faint">{FORMAT_LABEL[video.format]}</span>
      </span>
      {(posts.length > 0 || todos.length > 0 || words > 0 || video.targetDate) && (
        <span className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {posts.length > 0 && (
            <span className="flex gap-1">
              {posts.map((p) => (
                <PlatformGlyph
                  key={p.id}
                  platform={channel.get(p.channelId)!.platform}
                  size={22}
                  muted={p.status === "planned"}
                />
              ))}
            </span>
          )}
          {words > 0 && (
            <span className="chip" title="Script length when read aloud">
              <ScrollText size={13} />
              {formatDuration(seconds(words))}
            </span>
          )}
          {todos.length > 0 && (
            <span className="chip tabular" title="To-dos finished">
              <ListTodo size={13} />
              {todos.filter((t) => t.doneAt).length}/{todos.length}
            </span>
          )}
          {video.targetDate && video.stage !== "posted" && (
            <span className={clsx("chip", late && "!text-late")} title="Target date">
              <Clock size={13} />
              {formatDay(video.targetDate)}
            </span>
          )}
        </span>
      )}
    </button>
  );
}
