import { Ellipsis, FolderOpen, FolderPlus, FolderX, Link2, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";

import { addFolder, linkFile, linkFiles, loadLibrary, removeFolder } from "@/app/files";
import { act, go, useApp, useFilter, useIndex, useWorkspace } from "@/app/store";
import { formatMoment } from "@/domain/dates";
import { fileName, formatSize, suggestVideos, withoutHashtags } from "@/domain/files";
import type { Library, Video, VideoFile } from "@/domain/types";
import { FileDialogs, FileMenu, type FileDialog } from "@/ui/file-actions";
import { FilterHint, FilterMenu } from "@/ui/filter-menu";
import { FilePreview } from "@/ui/file-preview";
import { ActionMenu, Button, Dialog, Empty, IconButton, Segmented } from "@/ui/kit";

export function FilesPage() {
  const library = useApp((s) => s.library);
  useEffect(() => void loadLibrary(), []);
  if (!library) return null;
  if (library.folders.length) return <Files library={library} />;
  return (
    <>
      <header className="page-head">
        <h1>Files</h1>
      </header>
      <Empty
        title="See your finished videos here"
        action={
          <Button tone="primary" onClick={() => void addFolder()}>
            <FolderPlus size={16} />
            Choose a folder
          </Button>
        }
      >
        Choose the folder where you keep them. They stay where they are, and FollowMe shows them next to their scripts and
        posts.
      </Empty>
    </>
  );
}

function Files({ library: { folders, files } }: { library: Library }) {
  const { posts, videos } = useWorkspace();
  const { video } = useIndex();
  const { inScope } = useFilter();
  const [show, setShow] = useState<"all" | "free">("all");
  const [query, setQuery] = useState("");
  const suggested = suggestVideos(files, posts, videos);
  const needle = query.trim().toLowerCase();
  const target = (file: VideoFile) => file.videoId ?? suggested.get(file.path) ?? null;
  const mine = files.filter((f) => inScope(target(f)));
  const shown = mine.filter(
    (f) =>
      (show === "all" || !f.videoId) &&
      `${fileName(f.path)}\n${video.get(target(f) ?? "")?.title ?? ""}`.toLowerCase().includes(needle),
  );
  const guesses = mine.filter((f) => suggested.has(f.path));

  return (
    <>
      <header className="page-head">
        <h1>Files</h1>
        <FilterMenu />
        <Segmented
          label="Show"
          value={show}
          onChange={setShow}
          options={[
            ["all", "All"],
            ["free", "Not linked"],
          ]}
        />
        <input
          className="input !w-64"
          type="search"
          placeholder="Search files and titles"
          aria-label="Search files"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button onClick={() => void addFolder()}>
          <FolderPlus size={16} />
          Add a folder
        </Button>
      </header>
      <div className="mb-5 grid gap-1">
        {folders.map((folder) => {
          const inside = files.filter((f) => f.path.toLowerCase().startsWith(folder.path.toLowerCase()));
          return (
            <div key={folder.path} className="flex items-center gap-2 text-soft">
              <FolderOpen size={16} className="flex-none text-faint" />
              <span className="selectable truncate">{folder.path}</span>
              <span className={folder.found ? "flex-none text-faint" : "flex-none text-late"}>
                {folder.found
                  ? `${inside.length} ${inside.length === 1 ? "video" : "videos"}, ${formatSize(inside.reduce((sum, f) => sum + f.size, 0))}`
                  : "Not found right now"}
              </span>
              <ActionMenu
                trigger={
                  <IconButton label={`More for ${folder.path}`}>
                    <Ellipsis size={16} />
                  </IconButton>
                }
                entries={[
                  {
                    label: "Open in Explorer",
                    icon: FolderOpen,
                    onSelect: () => void act("open_folder", { path: folder.path }),
                  },
                  { label: "Stop showing it here", icon: FolderX, onSelect: () => void removeFolder(folder.path) },
                ]}
              />
            </div>
          );
        })}
      </div>
      {guesses.length > 0 && (
        <div className="surface mb-6 flex items-center gap-4 py-3.5 pr-3.5 pl-5">
          <Sparkles size={18} className="flex-none text-soft" />
          <p className="mr-auto">
            {guesses.length === 1
              ? "One file was finished right before an upload, so it's probably that video."
              : `${guesses.length} files were finished right before an upload, so they're probably those videos.`}
          </p>
          <Button
            tone="primary"
            onClick={() => void linkFiles(guesses.map((f) => ({ path: f.path, videoId: suggested.get(f.path)! })))}
          >
            <Link2 size={16} />
            {guesses.length === 1 ? "Link it" : `Link all ${guesses.length}`}
          </Button>
        </div>
      )}
      {shown.length ? (
        <div className="file-grid">
          {shown.map((file) => (
            <FileCard
              key={file.path}
              file={file}
              video={video.get(file.videoId ?? "")}
              guess={video.get(suggested.get(file.path) ?? "")}
            />
          ))}
        </div>
      ) : (
        <Empty title={needle ? "No file matches that" : show === "free" ? "Every file is linked" : "No videos in here"} />
      )}
      {!shown.length && files.length > mine.length && <FilterHint />}
    </>
  );
}

function FileCard({ file, video, guess }: { file: VideoFile; video?: Video; guess?: Video }) {
  const [dialog, setDialog] = useState<FileDialog>(null);
  const name = fileName(file.path);
  return (
    <article className="file-card" aria-label={name}>
      <button type="button" className="block w-full" aria-label={`Play ${name}`} onClick={() => setDialog("play")}>
        <FilePreview path={file.path} />
      </button>
      <div className="mt-2.5 flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <b className="block truncate leading-snug font-semibold" title={file.path}>
            {name}
          </b>
          <span className="block truncate text-[13px] text-faint">
            {formatSize(file.size)}, {formatMoment(file.modified)}
          </span>
        </div>
        <FileMenu file={file} onOpen={setDialog} />
      </div>
      {video ? (
        <button
          type="button"
          className="mt-1.5 line-clamp-2 text-left text-[13px] leading-snug text-soft hover:text-ink"
          title={video.title}
          onClick={() => go({ name: "video", id: video.id })}
        >
          {withoutHashtags(video.title)}
        </button>
      ) : guess ? (
        <div className="mt-1.5">
          <p className="mb-2 line-clamp-2 text-[13px] leading-snug text-faint italic" title={guess.title}>
            {withoutHashtags(guess.title)}?
          </p>
          <Button small onClick={() => void linkFile(file.path, guess.id)}>
            <Link2 size={14} />
            Link
          </Button>
        </div>
      ) : (
        <Button small className="mt-2" onClick={() => setDialog("link")}>
          <Link2 size={14} />
          Link to a video
        </Button>
      )}
      <FileDialogs file={file} dialog={dialog} onOpen={setDialog} />
    </article>
  );
}

/** The finished files of one video, for its own page. */
export function VideoFiles({ video }: { video: Video }) {
  const library = useApp((s) => s.library);
  const [picking, setPicking] = useState(false);
  if (!library?.folders.length) return null;
  const mine = library.files.filter((f) => f.videoId === video.id);
  return (
    <>
      {mine.length > 0 && (
        <div className="-mx-2 basis-full">
          {mine.map((file) => (
            <FileRow key={file.path} file={file} />
          ))}
        </div>
      )}
      <Button onClick={() => setPicking(true)}>
        <Link2 size={16} />
        {mine.length ? "Link another file" : "Link a finished video"}
      </Button>
      {picking && <PickDialog video={video} files={library.files} onClose={() => setPicking(false)} />}
    </>
  );
}

function FileRow({ file }: { file: VideoFile }) {
  const [dialog, setDialog] = useState<FileDialog>(null);
  return (
    <div className="row !px-2">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
        aria-label={`Play ${fileName(file.path)}`}
        onClick={() => setDialog("play")}
      >
        <FilePreview path={file.path} small />
        <span className="min-w-0">
          <span className="block truncate leading-tight">{fileName(file.path)}</span>
          <small className="text-faint">{formatSize(file.size)}</small>
        </span>
      </button>
      <FileMenu file={file} onOpen={setDialog} />
      <FileDialogs file={file} dialog={dialog} onOpen={setDialog} />
    </div>
  );
}

function PickDialog({ video, files, onClose }: { video: Video; files: VideoFile[]; onClose: () => void }) {
  const free = files.filter((f) => !f.videoId);
  return (
    <Dialog title="Which file is this video?" description="Files that aren't linked yet." width={560} onClose={onClose}>
      <div className="-mx-2 max-h-[52vh] overflow-y-auto">
        {free.map((file) => (
          <button
            key={file.path}
            type="button"
            className="row w-full !px-3 text-left"
            onClick={() => {
              onClose();
              void linkFile(file.path, video.id);
            }}
          >
            <FilePreview path={file.path} small />
            <span className="min-w-0 flex-1 truncate">{fileName(file.path)}</span>
            <span className="flex-none text-[13px] text-faint">{formatMoment(file.modified)}</span>
          </button>
        ))}
        {!free.length && <p className="px-3 py-4 text-soft">Every file already belongs to a video.</p>}
      </div>
    </Dialog>
  );
}
