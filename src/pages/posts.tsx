import { Copy, ExternalLink } from "lucide-react";
import { useState } from "react";

import { act, copyText, go, openOverlay, useFilter, useIndex, useWorkspace } from "@/app/store";
import { dayKey, formatMoment, timeKey } from "@/domain/dates";
import { formatCompact, latest } from "@/domain/numbers";
import { PLATFORM_LABEL, PLATFORMS, type Platform, type Post } from "@/domain/types";
import { FilterHint, FilterMenu } from "@/ui/filter-menu";
import { Button, Empty, IconButton, PlatformGlyph, ProjectChip, Segmented } from "@/ui/kit";
import { SyncStatus } from "@/ui/sync-status";

const FIRST = 60;

export function PostsPage({ channelId: wanted }: { channelId?: string }) {
  const { posts, channels } = useWorkspace();
  const { video, channel } = useIndex();
  const { postInScope } = useFilter();
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<Platform | "all">("all");
  // A channel hidden while its page is open gives way to all posts.
  const found = channel.get(wanted ?? "");
  const selected = found?.archived ? undefined : found;
  const channelId = selected?.id;
  const used = PLATFORMS.filter((p) => channels.some((c) => c.platform === p && !c.archived));

  const needle = query.trim().toLowerCase();
  const shown = posts.filter(
    (p) =>
      postInScope(p) &&
      (!channelId || p.channelId === channelId) &&
      (channelId || platform === "all" || channel.get(p.channelId)?.platform === platform) &&
      `${p.title} ${p.caption} ${video.get(p.videoId)?.title}`.toLowerCase().includes(needle),
  );
  const planned = shown.filter((p) => p.status === "planned");
  const posted = shown.filter((p) => p.status === "posted").reverse();
  return (
    <>
      <header className="page-head">
        {selected && <PlatformGlyph platform={selected.platform} size={40} />}
        <h1>{selected?.name ?? "Posts"}</h1>
        <FilterMenu />
        {selected && <SyncStatus channel={selected} />}
        {selected?.url && (
          <Button onClick={() => void act("open_url", { url: selected.url })}>
            <ExternalLink size={16} />
            Open channel
          </Button>
        )}
        {selected ? (
          <Button tone="quiet" onClick={() => go({ name: "posts" })}>
            All channels
          </Button>
        ) : (
          <Segmented
            label="Platform"
            value={platform}
            onChange={setPlatform}
            options={[["all", "All"], ...used.map((p): [Platform, string] => [p, PLATFORM_LABEL[p]])]}
          />
        )}
        <input
          className="input !w-56"
          type="search"
          placeholder="Search titles and captions"
          aria-label="Search posts"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </header>
      {!shown.length && (
        <Empty
          title={needle ? "No posts match that search" : "No posts here yet"}
          action={!needle && <Button onClick={() => go({ name: "videos" })}>Go to videos</Button>}
        >
          {needle ? "Try fewer words." : "Open a video and pick a channel under Posts to plan its first one."}
        </Empty>
      )}
      {!shown.length && posts.some((p) => (!channelId || p.channelId === channelId) && !postInScope(p)) && <FilterHint />}
      {planned.length > 0 && <PostList title="Planned" posts={planned} />}
      {posted.length > 0 && <PostList title="Posted" posts={posted} />}
    </>
  );
}

function PostList({ title, posts }: { title: string; posts: Post[] }) {
  const [all, setAll] = useState(false);
  return (
    <section className="-mx-3.5 mb-8">
      <h2 className="mb-1 px-3.5 text-[17px]">{title}</h2>
      {(all ? posts : posts.slice(0, FIRST)).map((p) => (
        <PostRow key={p.id} post={p} />
      ))}
      {!all && posts.length > FIRST && (
        <Button tone="quiet" small className="mt-2 ml-3.5" onClick={() => setAll(true)}>
          Show {posts.length - FIRST} more posts
        </Button>
      )}
    </section>
  );
}

export function PostRow({ post }: { post: Post }) {
  const { video, channel, project, numbersByPost, links } = useIndex();
  const source = video.get(post.videoId)!;
  const { platform, name } = channel.get(post.channelId)!;
  const { views, likes } = latest(numbersByPost.get(post.id));
  // YouTube publishes its scheduled videos by itself, and the next sync notices.
  const automatic = !!post.externalId && links.has(post.channelId);
  const due = !automatic && post.status === "planned" && post.publishAt && post.publishAt <= timeKey();
  const late = post.status === "planned" && post.publishAt && post.publishAt.slice(0, 10) < dayKey();
  return (
    <div className="row">
      <PlatformGlyph platform={platform} size={34} muted={post.status === "planned"} />
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        onClick={() => openOverlay({ name: "post", post, isNew: false })}
      >
        <span className="block truncate font-semibold">{post.title || source.title}</span>
        <span className="flex gap-3 text-[13px] text-faint">
          <span className="truncate">{name}</span>
          <ProjectChip project={project.get(source.projectId ?? "")} />
          {post.missing && <span className="text-late">No longer on {PLATFORM_LABEL[platform]}</span>}
        </span>
      </button>
      {due && (
        <Button small onClick={() => openOverlay({ name: "post", post, isNew: false, live: true })}>
          Mark as posted
        </Button>
      )}
      {post.caption && (
        <IconButton label="Copy caption" className="reveal" onClick={() => void copyText(post.caption, "Caption")}>
          <Copy size={16} />
        </IconButton>
      )}
      {post.url && (
        <IconButton label="Open the post" onClick={() => void act("open_url", { url: post.url })}>
          <ExternalLink size={16} />
        </IconButton>
      )}
      {post.status === "posted" && (
        <span className="tabular w-28 text-right">
          {views === null ? (
            <span className="text-faint">No numbers</span>
          ) : (
            <>
              <b className="font-semibold">{formatCompact(views)}</b> <span className="text-soft">views</span>
              {likes !== null && <small className="block text-faint">{formatCompact(likes)} likes</small>}
            </>
          )}
        </span>
      )}
      <span className={`w-32 text-right text-[13px] ${late ? "text-late" : "text-soft"}`}>
        {post.publishAt ? formatMoment(post.publishAt) : "No date"}
      </span>
    </div>
  );
}
