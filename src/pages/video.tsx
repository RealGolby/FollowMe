import { Archive, ArchiveRestore, ArrowLeft, Ellipsis, FolderOpen, FolderSearch, Plus, Trash2 } from "lucide-react";
import { useState, type CSSProperties } from "react";

import { useAutosave } from "@/app/autosave";
import { newPost } from "@/app/drafts";
import { act, deleteVideo, go, goBack, moveVideo, openOverlay, patchVideo, useIndex, useWorkspace } from "@/app/store";
import { formatMoment } from "@/domain/dates";
import { formatCompact, latest } from "@/domain/numbers";
import { STAGE_LABEL, STAGES, type Format, type Video } from "@/domain/types";
import { VideoFiles } from "@/pages/files";
import { ScriptEditor } from "@/pages/script-editor";
import { AddTodo, TodoRow } from "@/pages/todos";
import { ActionMenu, Button, Confirm, Empty, Field, GrowingText, IconButton, PlatformGlyph, Segmented } from "@/ui/kit";

export function VideoPage({ id, language }: { id: string; language?: string }) {
  const video = useIndex().video.get(id);
  if (!video) {
    return (
      <Empty
        title="This video no longer exists"
        action={<Button onClick={() => go({ name: "videos" })}>All videos</Button>}
      />
    );
  }
  return <VideoWorkspace video={video} language={language} />;
}

function VideoWorkspace({ video, language }: { video: Video; language?: string }) {
  const { projects } = useWorkspace();
  const { project } = useIndex();
  const [deleting, setDeleting] = useState(false);
  const [title, setTitle, flushTitle] = useAutosave(video.title, (next) => {
    if (next.trim()) void patchVideo(video.id, { title: next });
  });
  const stage = STAGES.indexOf(video.stage);
  const tint = project.get(video.projectId ?? "")?.color ?? "#f5f6f7";

  return (
    <>
      <div className="mb-3 flex items-center gap-2">
        <Button tone="quiet" small className="-ml-2.5" onClick={goBack}>
          <ArrowLeft size={16} />
          Back
        </Button>
        {video.archived && <span className="text-soft">Archived</span>}
        <div className="ml-auto">
          <ActionMenu
            trigger={
              <IconButton label="More actions">
                <Ellipsis size={18} />
              </IconButton>
            }
            entries={[
              video.archived
                ? {
                    label: "Bring back",
                    icon: ArchiveRestore,
                    onSelect: () => void patchVideo(video.id, { archived: false }),
                  }
                : {
                    label: "Archive",
                    icon: Archive,
                    onSelect: () => {
                      void patchVideo(video.id, { archived: true });
                      goBack();
                    },
                  },
              null,
              { label: "Delete…", icon: Trash2, onSelect: () => setDeleting(true) },
            ]}
          />
        </div>
      </div>
      <GrowingText
        className="title-input"
        aria-label="Title"
        maxLength={300}
        value={title}
        onChange={(e) => setTitle(e.target.value.replace(/\n/g, " "))}
        onBlur={() => {
          flushTitle();
          if (!title.trim()) setTitle(video.title);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          e.currentTarget.blur();
        }}
      />
      <div className="stages mt-5 mb-8" role="group" aria-label="Stage" style={{ "--tint": tint } as CSSProperties}>
        {STAGES.map((s, i) => (
          <button
            key={s}
            type="button"
            className={i <= stage ? "reached" : undefined}
            aria-current={i === stage ? "step" : undefined}
            onClick={() => {
              if (i !== stage) void moveVideo(video.id, s, null);
            }}
          >
            {s === "idea" ? "Idea" : STAGE_LABEL[s]}
          </button>
        ))}
      </div>
      <div className="video-layout">
        <ScriptEditor video={video} language={language} />
        <aside className="grid gap-7">
          <section className="grid gap-4">
            <Field label="Project">
              <select
                className="input"
                value={video.projectId ?? ""}
                onChange={(e) => void patchVideo(video.id, { projectId: e.target.value || null })}
              >
                <option value="">No project</option>
                {projects
                  .filter((p) => !p.archived || p.id === video.projectId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </Field>
            <div className="grid grid-cols-[auto_1fr] gap-3">
              <div className="field">
                <span>Format</span>
                <Segmented<Format>
                  label="Format"
                  value={video.format}
                  onChange={(format) => void patchVideo(video.id, { format })}
                  options={[
                    ["short", "Short"],
                    ["long", "Long"],
                  ]}
                />
              </div>
              <Field label="Target date">
                <input
                  type="date"
                  className="input"
                  value={video.targetDate ?? ""}
                  onChange={(e) => void patchVideo(video.id, { targetDate: e.target.value || null })}
                />
              </Field>
            </div>
          </section>
          <Posts video={video} />
          <Todos video={video} />
          <Notes video={video} />
          <Folder video={video} />
        </aside>
      </div>
      {deleting && (
        <Confirm
          title="Delete this video?"
          description="Its scripts, posts, numbers and to-dos are deleted too. Its files stay where they are."
          action="Delete video"
          onClose={() => setDeleting(false)}
          onConfirm={() => {
            goBack();
            void deleteVideo(video.id);
          }}
        />
      )}
    </>
  );
}

function Posts({ video }: { video: Video }) {
  const { channels } = useWorkspace();
  const { postsByVideo, channel, numbersByPost } = useIndex();
  const posts = postsByVideo.get(video.id) ?? [];
  const free = channels.filter((c) => !c.archived && !posts.some((p) => p.channelId === c.id));
  return (
    <section>
      <h2 className="mb-2 text-base">Posts</h2>
      <div className="-mx-2">
        {posts.map((post) => {
          const { platform, name } = channel.get(post.channelId)!;
          const { views } = latest(numbersByPost.get(post.id));
          return (
            <button
              key={post.id}
              type="button"
              className="row w-full !px-2 text-left"
              onClick={() => openOverlay({ name: "post", post, isNew: false })}
            >
              <PlatformGlyph platform={platform} size={30} muted={post.status === "planned"} />
              <span className="min-w-0 flex-1">
                <span className="block truncate leading-tight">{name}</span>
                <small className="text-faint">
                  {post.status === "planned" ? "Planned" : "Posted"}
                  {post.publishAt && ` · ${formatMoment(post.publishAt)}`}
                </small>
              </span>
              {views !== null && <span className="tabular text-soft">{formatCompact(views)} views</span>}
            </button>
          );
        })}
      </div>
      {free.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {free.map((c) => (
            <Button key={c.id} small title={`Plan a post on ${c.name}`} onClick={() => newPost(video, c.id)}>
              <Plus size={14} />
              {c.name}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}

function Todos({ video }: { video: Video }) {
  const todos = useIndex().todosByVideo.get(video.id) ?? [];
  return (
    <section>
      <h2 className="mb-2 text-base">To-dos</h2>
      <div className="-mx-2">
        {[...todos]
          .sort((a, b) => Number(!!a.doneAt) - Number(!!b.doneAt))
          .map((t) => (
            <TodoRow key={t.id} todo={t} compact />
          ))}
      </div>
      <AddTodo videoId={video.id} />
    </section>
  );
}

function Notes({ video }: { video: Video }) {
  const [notes, setNotes, flush] = useAutosave(video.notes, (next) => void patchVideo(video.id, { notes: next }));
  return (
    <section>
      <h2 className="mb-2 text-base">Notes</h2>
      <GrowingText
        className="input min-h-20 leading-relaxed"
        aria-label="Notes"
        placeholder="References, thumbnail ideas, music…"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        onBlur={flush}
      />
    </section>
  );
}

function Folder({ video }: { video: Video }) {
  async function choose() {
    const folder = await act<string | null>("choose_folder", {
      title: "Choose the folder with this video's files",
      start: video.folder,
    });
    if (folder) void patchVideo(video.id, { folder });
  }
  return (
    <section>
      <h2 className="mb-2 text-base">Files</h2>
      <div className="flex flex-wrap gap-2">
        <VideoFiles video={video} />
        {video.folder ? (
          <div className="flex min-w-0 basis-full items-center gap-1">
            <Button
              className="min-w-0 flex-1 !justify-start"
              title={video.folder}
              onClick={() => void act("open_folder", { path: video.folder })}
            >
              <FolderOpen size={16} className="flex-none" />
              <span className="truncate">{video.folder.split(/[\\/]/).filter(Boolean).at(-1)}</span>
            </Button>
            <IconButton label="Choose another folder" onClick={() => void choose()}>
              <FolderSearch size={17} />
            </IconButton>
          </div>
        ) : (
          <Button onClick={() => void choose()}>
            <FolderSearch size={16} />
            Link a folder
          </Button>
        )}
      </div>
    </section>
  );
}
