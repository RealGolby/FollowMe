import { ArrowRight, Lightbulb, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { draftVideo } from "@/app/drafts";
import { go, saveVideo, useApp, useFilter, useIndex, useWorkspace } from "@/app/store";
import { addDays, dayKey } from "@/domain/dates";
import { followersGained, formatChange, sumKnown, viewsGained } from "@/domain/numbers";
import { STAGES } from "@/domain/types";
import { PostRow } from "@/pages/posts";
import { Stat } from "@/pages/numbers";
import { TodoRow } from "@/pages/todos";
import { VideoCard } from "@/pages/videos";
import { FilterMenu } from "@/ui/filter-menu";
import { Button, Empty, IconButton } from "@/ui/kit";

export function TodayPage() {
  const { videos, posts, todos, channels, projects } = useWorkspace();
  const { numbersByPost, numbersByChannel } = useIndex();
  const projectId = useApp((s) => s.projectId);
  const { inScope, postInScope } = useFilter();
  const [idea, setIdea] = useState("");
  const today = dayKey();
  const soon = addDays(today, 7);
  const from = addDays(today, -28);

  const duePosts = posts.filter(
    (p) => p.status === "planned" && p.publishAt && p.publishAt.slice(0, 10) <= soon && postInScope(p),
  );
  const dueTodos = todos.filter((t) => !t.doneAt && t.dueDate && t.dueDate <= soon && inScope(t.videoId));
  const next = [
    ...duePosts.map((post) => ({ at: post.publishAt!, post, todo: null })),
    ...dueTodos.map((todo) => ({ at: todo.dueDate!, post: null, todo })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const active = videos
    .filter((v) => inScope(v.id) && v.stage !== "idea" && v.stage !== "posted")
    .sort(
      (a, b) =>
        (a.targetDate ?? "9999").localeCompare(b.targetDate ?? "9999") ||
        STAGES.indexOf(b.stage) - STAGES.indexOf(a.stage),
    )
    .slice(0, 6);

  const posted = posts.filter((p) => p.status === "posted" && postInScope(p));
  const views = sumKnown(posted.map((p) => viewsGained(p, numbersByPost.get(p.id), from)));
  const used = new Set(posted.map((p) => p.channelId));
  const visible = channels.filter((c) => !c.archived && (projectId === null || used.has(c.id)));
  const followers = sumKnown(visible.map((c) => followersGained(numbersByChannel.get(c.id), from)));
  const project = projects.find((p) => p.id === projectId);

  return (
    <>
      <header className="page-head !mb-5">
        <h1>{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</h1>
        <FilterMenu />
      </header>
      <form
        className="surface mb-10 flex items-center gap-4 py-2 pr-2.5 pl-5 focus-within:bg-fill-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!idea.trim()) return;
          const video = { ...draftVideo(projectId), title: idea };
          void saveVideo(video);
          setIdea("");
          toast.success("Added to Ideas", {
            action: { label: "Open", onClick: () => go({ name: "video", id: video.id }) },
          });
        }}
      >
        <Lightbulb size={21} className="flex-none text-soft" />
        <input
          className="h-12 w-full bg-transparent text-lg outline-none"
          aria-label="New video idea"
          placeholder={project ? `Next idea for ${project.name}…` : "What's the next video about?"}
          maxLength={300}
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
        />
        <IconButton type="submit" label="Save idea" className="!size-10" disabled={!idea.trim()}>
          <ArrowRight size={20} />
        </IconButton>
      </form>

      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] items-start gap-10">
        <section>
          <h2 className="mb-1 text-lg">Next seven days</h2>
          <div className="-mx-3.5">
            {!next.length && (
              <Empty
                title="Nothing planned"
                action={
                  <Button onClick={() => go({ name: "calendar" })}>
                    <Send size={15} />
                    Plan the week
                  </Button>
                }
              >
                Posts and to-dos with a date in the next week show up here.
              </Empty>
            )}
            {next.map(({ post, todo }) =>
              post ? <PostRow key={post.id} post={post} /> : <TodoRow key={todo!.id} todo={todo!} plain />,
            )}
          </div>
        </section>
        <section>
          <h2 className="mb-3 text-lg">In the works</h2>
          {active.length ? (
            <div className="grid gap-2">
              {active.map((v) => (
                <VideoCard key={v.id} video={v} />
              ))}
            </div>
          ) : (
            <p className="max-w-sm text-soft">Move an idea to Script and it stays here until it's posted.</p>
          )}
        </section>
      </div>

      {(views !== null || followers !== null) && (
        <section className="mt-12">
          <h2 className="mb-3 text-lg">Last 28 days</h2>
          <div className="grid grid-cols-4 gap-6">
            <Stat label="New views" value={views === null ? "–" : formatChange(views)} />
            <Stat label="New followers" value={followers === null ? "–" : formatChange(followers)} />
            <Stat label="Posts" value={String(posted.filter((p) => p.publishAt!.slice(0, 10) >= from).length)} />
          </div>
        </section>
      )}
    </>
  );
}
