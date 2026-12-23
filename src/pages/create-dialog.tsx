import { useState } from "react";

import { draftTodo, draftVideo } from "@/app/drafts";
import { closeOverlay, go, saveTodo, saveVideo, useApp, useWorkspace, type CreateKind } from "@/app/store";
import type { Format } from "@/domain/types";
import { Button, Dialog, Field, Segmented } from "@/ui/kit";

export function CreateDialog({ kind: initial, date }: { kind: CreateKind; date?: string }) {
  const { projects, videos } = useWorkspace();
  const { projectId, view } = useApp();
  const [kind, setKind] = useState(initial);
  const [title, setTitle] = useState("");
  const [project, setProject] = useState(projectId ?? "");
  const [format, setFormat] = useState<Format>("short");
  const [videoId, setVideoId] = useState(view.name === "video" ? view.id : "");
  const [day, setDay] = useState(date ?? "");

  function submit(open: boolean) {
    if (!title.trim()) return;
    if (kind === "todo") void saveTodo(draftTodo(title, videoId || null, day || null));
    else {
      const video = { ...draftVideo(project || null), title, format, targetDate: day || null };
      void saveVideo(video);
      if (open) go({ name: "video", id: video.id });
    }
    closeOverlay();
  }

  return (
    <Dialog title="New" locked={!!title.trim()} onClose={closeOverlay}>
      <form
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          submit(false);
        }}
      >
        <Segmented
          label="What to create"
          value={kind}
          onChange={setKind}
          options={[
            ["video", "Video idea"],
            ["todo", "To-do"],
          ]}
        />
        <Field label={kind === "video" ? "What is it about?" : "What needs doing?"}>
          <input
            autoFocus
            className="input !min-h-12 !text-base"
            maxLength={300}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          {kind === "video" ? (
            <Field label="Project">
              <select className="input" value={project} onChange={(e) => setProject(e.target.value)}>
                <option value="">No project</option>
                {projects
                  .filter((p) => !p.archived)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </Field>
          ) : (
            <Field label="Video">
              <select className="input" value={videoId} onChange={(e) => setVideoId(e.target.value)}>
                <option value="">Not tied to a video</option>
                {videos
                  .filter((v) => !v.archived)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          <Field label={kind === "video" ? "Target date" : "Due date"}>
            <input type="date" className="input" value={day} onChange={(e) => setDay(e.target.value)} />
          </Field>
        </div>
        {kind === "video" && (
          <Segmented
            label="Format"
            value={format}
            onChange={setFormat}
            options={[
              ["short", "Short or Reel"],
              ["long", "Long video"],
            ]}
          />
        )}
        <div className="flex justify-end gap-2">
          {kind === "video" && (
            <Button disabled={!title.trim()} onClick={() => submit(true)}>
              Add and open
            </Button>
          )}
          <Button type="submit" tone="primary" disabled={!title.trim()}>
            {kind === "video" ? "Add idea" : "Add to-do"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
