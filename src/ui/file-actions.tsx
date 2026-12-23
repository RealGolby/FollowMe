import { convertFileSrc } from "@tauri-apps/api/core";
import { Ellipsis, ExternalLink, FolderOpen, Link2, Link2Off, PencilLine, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { draftVideo } from "@/app/drafts";
import { linkFile, renameFile, trashFile } from "@/app/files";
import { act, go, saveVideo, useApp, useIndex, useWorkspace } from "@/app/store";
import { formatDay, formatMoment } from "@/domain/dates";
import { baseName, fileName, formatSize, withoutHashtags } from "@/domain/files";
import type { VideoFile } from "@/domain/types";
import { ActionMenu, Button, Confirm, Dialog, Field, IconButton } from "@/ui/kit";

export type FileDialog = "play" | "link" | "rename" | "trash" | null;
interface Props {
  file: VideoFile;
  onOpen: (dialog: FileDialog) => void;
}

export function FileMenu({ file, onOpen }: Props) {
  return (
    <ActionMenu
      trigger={
        <IconButton label={`More for ${fileName(file.path)}`}>
          <Ellipsis size={17} />
        </IconButton>
      }
      entries={[
        {
          label: "Open in your player",
          icon: ExternalLink,
          onSelect: () => void act("play_file", { path: file.path }),
        },
        { label: "Show in Explorer", icon: FolderOpen, onSelect: () => void act("show_file", { path: file.path }) },
        null,
        { label: file.videoId ? "Link to another video" : "Link to a video", icon: Link2, onSelect: () => onOpen("link") },
        ...(file.videoId
          ? [{ label: "Remove the link", icon: Link2Off, onSelect: () => void linkFile(file.path, null) }]
          : []),
        { label: "Rename", icon: PencilLine, onSelect: () => onOpen("rename") },
        null,
        { label: "Move to Recycle Bin…", icon: Trash2, onSelect: () => onOpen("trash") },
      ]}
    />
  );
}

export function FileDialogs({ file, dialog, onOpen }: Props & { dialog: FileDialog }) {
  const onClose = () => onOpen(null);
  if (dialog === "play") return <PlayDialog file={file} onClose={onClose} />;
  if (dialog === "link") return <LinkDialog file={file} onClose={onClose} />;
  if (dialog === "rename") return <RenameDialog file={file} onClose={onClose} />;
  if (dialog === "trash")
    return (
      <Confirm
        title={`Move ${fileName(file.path)} to the Recycle Bin?`}
        description={`This moves the file itself (${formatSize(file.size)}). Restore it from the Recycle Bin and it shows up here again. The video, its script and its posts stay.`}
        action="Move to Recycle Bin"
        onClose={onClose}
        onConfirm={() => void trashFile(file.path)}
      />
    );
  return null;
}

function PlayDialog({ file, onClose }: { file: VideoFile; onClose: () => void }) {
  const [failed, setFailed] = useState(false);
  const video = useIndex().video.get(file.videoId ?? "");
  return (
    <Dialog
      title={fileName(file.path)}
      description={`${formatSize(file.size)}, ${formatMoment(file.modified)}`}
      width={760}
      onClose={onClose}
    >
      {failed ? (
        <p className="surface p-6 text-soft">FollowMe can't show this type of video. Open it in your player instead.</p>
      ) : (
        <video
          className="mx-auto max-h-[60vh] max-w-full rounded-xl bg-black"
          src={convertFileSrc(file.path)}
          controls
          autoPlay
          onError={() => setFailed(true)}
        />
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {video && (
          <Button
            className="mr-auto min-w-0"
            onClick={() => {
              onClose();
              go({ name: "video", id: video.id });
            }}
          >
            <span className="max-w-72 truncate">{withoutHashtags(video.title)}</span>
          </Button>
        )}
        <Button onClick={() => void act("show_file", { path: file.path })}>
          <FolderOpen size={16} />
          Show in Explorer
        </Button>
        <Button onClick={() => void act("play_file", { path: file.path })}>
          <ExternalLink size={16} />
          Open in your player
        </Button>
      </div>
    </Dialog>
  );
}

function LinkDialog({ file, onClose }: { file: VideoFile; onClose: () => void }) {
  const { videos } = useWorkspace();
  const { postsByVideo } = useIndex();
  const projectId = useApp((s) => s.projectId);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const date = (id: string, fallback = "") =>
    (postsByVideo.get(id) ?? []).map((p) => p.publishAt ?? "").reduce((a, b) => (a > b ? a : b), "") || fallback;
  const shown = videos
    .filter((v) => !v.archived && v.title.toLowerCase().includes(needle))
    .map((v) => ({ ...v, at: date(v.id, v.createdAt) }))
    .sort((a, b) => b.at.localeCompare(a.at));

  function choose(id: string) {
    onClose();
    void linkFile(file.path, id);
  }
  async function create() {
    const video = { ...draftVideo(projectId), title: query.trim() || baseName(file.path), stage: "ready" as const };
    onClose();
    if (await saveVideo(video)) await linkFile(file.path, video.id);
  }
  return (
    <Dialog title={`Which video is ${fileName(file.path)}?`} width={560} onClose={onClose}>
      <input
        autoFocus
        className="input"
        type="search"
        placeholder="Search your videos"
        aria-label="Search your videos"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="-mx-2 mt-3 max-h-[46vh] overflow-y-auto">
        {shown.map((v) => (
          <button key={v.id} type="button" className="row w-full !px-3 text-left" onClick={() => choose(v.id)}>
            <span className="min-w-0 flex-1 truncate">{v.title}</span>
            <span className="flex-none text-[13px] text-faint">{v.at && formatDay(v.at)}</span>
          </button>
        ))}
        {!shown.length && <p className="px-3 py-4 text-soft">No video with that title.</p>}
      </div>
      <Button className="mt-4 max-w-full" onClick={() => void create()}>
        <Plus size={16} className="flex-none" />
        <span className="truncate">New video “{query.trim() || baseName(file.path)}”</span>
      </Button>
    </Dialog>
  );
}

function RenameDialog({ file, onClose }: { file: VideoFile; onClose: () => void }) {
  const [name, setName] = useState(baseName(file.path));
  return (
    <Dialog title="Rename the file" width={460} onClose={onClose}>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (await renameFile(file.path, name)) onClose();
        }}
      >
        <Field label="Name" hint={`The file itself is renamed. It stays a ${fileName(file.path).split(".").at(-1)} file.`}>
          <input
            autoFocus
            className="input"
            required
            maxLength={150}
            value={name}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" tone="primary" disabled={!name.trim()}>
            Rename
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
