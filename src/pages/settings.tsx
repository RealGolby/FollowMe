import {
  ArchiveRestore,
  Ellipsis,
  Eye,
  EyeOff,
  FolderOpen,
  History,
  KeyRound,
  Pencil,
  Plus,
  Trash2,
  Unlink,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  act,
  deleteChannel,
  deleteProject,
  openOverlay,
  saveChannel,
  saveProject,
  toggleChannel,
  toggleProject,
  useIndex,
  useWorkspace,
  write,
} from "@/app/store";
import { formatMoment } from "@/domain/dates";
import {
  languageName,
  LANGUAGES,
  newId,
  PLATFORM_LABEL,
  PLATFORMS,
  type BackupFile,
  type Channel,
  type Platform,
  type Project,
} from "@/domain/types";
import { ActionMenu, Button, Confirm, Dialog, Field, IconButton, PlatformGlyph } from "@/ui/kit";
import { SyncStatus } from "@/ui/sync-status";

export function SettingsPage() {
  return (
    <div className="max-w-[900px]">
      <header className="page-head">
        <h1>Settings</h1>
      </header>
      <Channels />
      <Projects />
      <Backups />
    </div>
  );
}

function SectionHead({ title, children, action }: { title: string; children: string; action?: React.ReactNode }) {
  return (
    <header className="mb-3 flex items-end gap-4">
      <div className="mr-auto">
        <h2 className="text-lg">{title}</h2>
        <p className="max-w-xl text-soft">{children}</p>
      </div>
      {action}
    </header>
  );
}

const ACCESS: Partial<Record<Platform, string>> = {
  tiktok: "Change TikTok access",
  instagram: "Use a new token",
};
const LEAVING: Partial<Record<Platform, string>> = {
  youtube:
    "Syncing stops and Google forgets this sign-in. The numbers that came from YouTube are deleted here, because Google's rules ask for it.",
  tiktok: "Syncing stops and TikTok forgets this sign-in. The numbers that came from TikTok are deleted here.",
  instagram:
    "Syncing stops and FollowMe deletes its token. The numbers that came from Instagram are deleted here.",
};

function Channels() {
  const { channels } = useWorkspace();
  const { links } = useIndex();
  const [leaving, setLeaving] = useState<Channel | null>(null);
  const [editing, setEditing] = useState<{ channel: Channel; isNew: boolean } | null>(null);
  return (
    <section className="mb-12">
      <SectionHead
        title="Channels"
        action={
          <Button
            onClick={() =>
              setEditing({
                isNew: true,
                channel: {
                  id: newId(),
                  platform: "youtube",
                  name: "",
                  login: "",
                  language: "",
                  url: "",
                  position: channels.length,
                  archived: false,
                },
              })
            }
          >
            <Plus size={16} />
            Add channel
          </Button>
        }
      >
        Everywhere you post. Connected channels bring in their videos and numbers by themselves. The
        eye hides a channel and its posts on every page.
      </SectionHead>
      <div className="-mx-3.5">
        {channels.map((c) => (
          <div key={c.id} className="row">
            <PlatformGlyph platform={c.platform} size={34} muted={c.archived} />
            <div className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{c.name}</span>
              <span className="text-[13px] text-faint">
                {[PLATFORM_LABEL[c.platform], c.language && languageName(c.language), c.login, c.archived && "Hidden"]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {links.get(c.id)?.error && (
                <span className="selectable block text-[13px] text-late">{links.get(c.id)!.error}</span>
              )}
            </div>
            {!c.archived && <SyncStatus channel={c} small />}
            <IconButton
              label={c.archived ? `Show ${c.name}` : `Hide ${c.name}`}
              onClick={() => void toggleChannel(c)}
            >
              {c.archived ? <EyeOff size={17} /> : <Eye size={17} />}
            </IconButton>
            <IconButton label={`Edit ${c.name}`} onClick={() => setEditing({ channel: c, isNew: false })}>
              <Pencil size={16} />
            </IconButton>
            {links.has(c.id) && (
              <ActionMenu
                trigger={
                  <IconButton label={`More for ${c.name}`}>
                    <Ellipsis size={17} />
                  </IconButton>
                }
                entries={[
                  {
                    label: ACCESS[c.platform] ?? "Change Google access",
                    icon: KeyRound,
                    onSelect: () => openOverlay({ name: "connect", channelId: c.id, setup: true }),
                  },
                  { label: `Disconnect ${PLATFORM_LABEL[c.platform]}`, icon: Unlink, onSelect: () => setLeaving(c) },
                ]}
              />
            )}
          </div>
        ))}
      </div>
      {leaving && (
        <Confirm
          title={`Disconnect ${leaving.name}?`}
          description={
            `${LEAVING[leaving.platform]} Your videos, scripts and posts stay.`
          }
          action="Disconnect"
          onClose={() => setLeaving(null)}
          onConfirm={() => void write("disconnect_channel", { channelId: leaving.id })}
        />
      )}
      {editing && <ChannelDialog key={editing.channel.id} {...editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function ChannelDialog({ channel, isNew, onClose }: { channel: Channel; isNew: boolean; onClose: () => void }) {
  const { channels, posts, projects } = useWorkspace();
  const link = useIndex().links.get(channel.id);
  const [draft, setDraft] = useState(channel);
  const [project, setProject] = useState(link?.projectId ?? "");
  const set = (patch: Partial<Channel>) => setDraft({ ...draft, ...patch });
  const logins = [...new Set(channels.map((c) => c.login).filter(Boolean))];
  const used = posts.some((p) => p.channelId === channel.id);
  return (
    <Dialog
      title={isNew ? "Add a channel" : "Edit channel"}
      locked={draft !== channel || project !== (link?.projectId ?? "")}
      onClose={onClose}
    >
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          if (link && project !== (link.projectId ?? ""))
            void write("set_link_project", { channelId: channel.id, projectId: project || null });
          if (await saveChannel(draft)) onClose();
        }}
      >
        <div className="grid grid-cols-2 gap-4">
          <Field label="Platform">
            <select
              className="input"
              disabled={!!link}
              value={draft.platform}
              onChange={(e) => set({ platform: e.target.value as Platform })}
            >
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {PLATFORM_LABEL[p]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Language">
            <select className="input" value={draft.language} onChange={(e) => set({ language: e.target.value })}>
              <option value="">Mixed or not set</option>
              {Object.entries(LANGUAGES).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Name">
          <input
            autoFocus
            required
            className="input"
            maxLength={300}
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </Field>
        <Field label="Sign-in account" hint="A name you'll recognise. Never type a password here.">
          <input
            className="input"
            list="logins"
            placeholder="For example: Main Google"
            value={draft.login}
            onChange={(e) => set({ login: e.target.value })}
          />
        </Field>
        {link && (
          <Field label={`Add new videos from ${link.title} to`}>
            <select className="input" value={project} onChange={(e) => setProject(e.target.value)}>
              <option value="">No project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <datalist id="logins">
          {logins.map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>
        <Field label="Link">
          <input
            type="url"
            className="input"
            placeholder="https://"
            value={draft.url}
            onChange={(e) => set({ url: e.target.value })}
          />
        </Field>
        <div className="mt-1 flex items-center justify-end gap-2">
          {!isNew && !used && !link && (
            <IconButton
              label="Delete channel"
              className="mr-auto"
              onClick={() => {
                void deleteChannel(channel.id);
                onClose();
              }}
            >
              <Trash2 size={17} />
            </IconButton>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" tone="primary">
            {isNew ? "Add channel" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const COLORS = ["#35c27a", "#3f9bff", "#9b7bff", "#ff6fa5", "#ff7a59", "#f0b03f", "#2fc4c0", "#d85bf0"];

function Projects() {
  const { projects } = useWorkspace();
  const { video } = useIndex();
  const [deleting, setDeleting] = useState<Project | null>(null);
  const used = (id: string) => [...video.values()].filter((v) => v.projectId === id).length;
  return (
    <section className="mb-12">
      <SectionHead
        title="Projects"
        action={
          <Button
            onClick={() =>
              void saveProject({
                id: newId(),
                name: "New project",
                color: COLORS.find((c) => !projects.some((p) => p.color === c)) ?? COLORS[0]!,
                position: projects.length,
                archived: false,
              })
            }
          >
            <Plus size={16} />
            Add project
          </Button>
        }
      >
        Each project has a colour. The window takes it on while you work in that project.
      </SectionHead>
      <div className="-mx-3.5">
        {[...projects]
          .sort((a, b) => a.position - b.position)
          .map((p) => (
            <ProjectRow key={p.id} project={p} videos={used(p.id)} onDelete={() => setDeleting(p)} />
          ))}
      </div>
      {deleting && (
        <Confirm
          title={`Delete ${deleting.name}?`}
          description="Its videos stay, just without a project."
          action="Delete project"
          onClose={() => setDeleting(null)}
          onConfirm={() => void deleteProject(deleting.id)}
        />
      )}
    </section>
  );
}

function ProjectRow({ project, videos, onDelete }: { project: Project; videos: number; onDelete: () => void }) {
  const [name, setName] = useState(project.name);
  const [color, setColor] = useState(project.color);
  return (
    <div className="row">
      <label className="relative size-7 flex-none rounded-full" style={{ background: color }} title="Change the colour">
        <input
          type="color"
          className="absolute inset-0 size-full opacity-0"
          aria-label={`Colour of ${project.name}`}
          value={color}
          onChange={(e) => setColor(e.target.value)}
          onBlur={() => color !== project.color && void saveProject({ ...project, color })}
        />
      </label>
      <input
        className="min-w-0 flex-1 bg-transparent font-semibold outline-none"
        aria-label="Project name"
        maxLength={300}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => {
          if (!name.trim()) setName(project.name);
          else if (name !== project.name) void saveProject({ ...project, name });
        }}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
      <span className="text-[13px] text-faint">
        {videos} {videos === 1 ? "video" : "videos"}
      </span>
      <IconButton
        label={project.archived ? `Show ${project.name}` : `Hide ${project.name}`}
        onClick={() => void toggleProject(project)}
      >
        {project.archived ? <EyeOff size={17} /> : <Eye size={17} />}
      </IconButton>
      <IconButton label={`Delete ${project.name}`} onClick={onDelete}>
        <Trash2 size={16} />
      </IconButton>
    </div>
  );
}

const KIND: Record<string, string> = {
  daily: "Automatic",
  manual: "Made by you",
  "before-restore": "Before a restore",
  "before-import": "Before connecting a channel",
  "before-update": "Before an update",
};

function Backups() {
  const { dataDir } = useWorkspace();
  const [files, setFiles] = useState<BackupFile[]>([]);
  const [restoring, setRestoring] = useState<BackupFile | null>(null);
  const refresh = useCallback(async () => setFiles((await act<BackupFile[]>("backups_list")) ?? []), []);
  useEffect(() => void refresh(), [refresh]);
  return (
    <section>
      <SectionHead
        title="Backups"
        action={
          <Button
            onClick={async () => {
              if (await act<string>("backup_create")) toast.success("Backup saved");
              void refresh();
            }}
          >
            <Plus size={16} />
            Back up now
          </Button>
        }
      >
        One is made each day you open the app, and the last 14 are kept. Yours are never removed.
      </SectionHead>
      <div className="-mx-3.5">
        {files.slice(0, 10).map((f) => (
          <div key={f.name} className="row">
            <History size={18} className="flex-none text-faint" />
            <span className="flex-1">{formatMoment(f.createdAt)}</span>
            <span className="text-[13px] text-faint">{KIND[f.name.replace(/-\d{4}-.*$/, "")] ?? "Backup"}</span>
            <Button small className="reveal" onClick={() => setRestoring(f)}>
              <ArchiveRestore size={15} />
              Restore
            </Button>
          </div>
        ))}
      </div>
      <p className="selectable mt-4 flex items-center gap-3 text-[13px] text-soft">
        Everything is stored in {dataDir}
        <Button small onClick={() => void act("open_data_folder")}>
          <FolderOpen size={15} />
          Open
        </Button>
      </p>
      {restoring && (
        <Confirm
          title={`Go back to ${formatMoment(restoring.createdAt)}?`}
          description="Everything since then is replaced. The current state is backed up first, so you can undo this."
          action="Restore"
          onClose={() => setRestoring(null)}
          onConfirm={async () => {
            if (await write("backup_restore", { name: restoring.name })) toast.success("Backup restored");
            void refresh();
          }}
        />
      )}
    </section>
  );
}
