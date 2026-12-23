import { Clapperboard, Copy, ExternalLink, Trash2 } from "lucide-react";
import { useState } from "react";

import {
  act,
  closeOverlay,
  copyText,
  deletePost,
  go,
  saveNumbers,
  savePost,
  useIndex,
  useWorkspace,
  write,
} from "@/app/store";
import { dayKey, formatDay, timeKey } from "@/domain/dates";
import { emptyMetrics, formatNumber, METRICS, parseNumber } from "@/domain/numbers";
import { languageName, PLATFORM_LABEL, type Metrics, type Platform, type Post } from "@/domain/types";
import { Button, Dialog, Field, IconButton, Segmented } from "@/ui/kit";

const TITLE_LIMIT: Partial<Record<Platform, number>> = { youtube: 100 };
const CAPTION_LIMIT: Partial<Record<Platform, number>> = { youtube: 5000, instagram: 2200, x: 280 };
const LABELS: Record<keyof Metrics, string> = {
  views: "Views",
  likes: "Likes",
  comments: "Comments",
  shares: "Shares",
  saves: "Saves",
  followersGained: "New followers",
  watchHours: "Watch time (hours)",
  avgWatched: "Average watched (%)",
  clickRate: "Click rate (%)",
};
/** What a connected channel fills in by itself, and what is left to type. */
const FILLED_IN: Partial<Record<Platform, string>> = {
  youtube:
    "YouTube fills these in. Only the click rate is up to you, because Google doesn't share it with apps like this one.",
  tiktok: "TikTok fills in views, likes, comments and shares. It doesn't share the others with apps like this one.",
  instagram:
    "Instagram fills in views, likes, comments, shares, saves and watch time. It doesn't share the others for Reels.",
};
const DECIMAL = new Set<keyof Metrics>(["watchHours", "avgWatched", "clickRate"]);

/** A plan that has passed is most likely when it went out. */
const wentLive = (post: Post): Post => ({
  ...post,
  status: "posted",
  publishAt: post.publishAt && post.publishAt <= timeKey() ? post.publishAt : timeKey(),
});

export function PostDialog({ post, isNew, live }: { post: Post; isNew: boolean; live?: boolean }) {
  const { channels } = useWorkspace();
  const { video, channel, links } = useIndex();
  const [draft, setDraft] = useState(() => (live ? wentLive(post) : post));
  const [tab, setTab] = useState<"post" | "numbers">("post");
  const source = video.get(post.videoId);
  const { platform, language } = channel.get(draft.channelId)!;
  /** Live on a connected channel. The next sync would undo any change made here. */
  const mirrored = !!post.externalId && post.status === "posted" && links.has(post.channelId);
  const changed = JSON.stringify(draft) !== JSON.stringify(post);
  const set = (patch: Partial<Post>) => setDraft({ ...draft, ...patch });
  const titleLimit = TITLE_LIMIT[platform];
  const captionLimit = CAPTION_LIMIT[platform];
  const captionLength = [...draft.caption].length;

  async function submit() {
    if (await savePost(draft)) closeOverlay();
  }
  return (
    <Dialog
      title={isNew ? "Plan a post" : mirrored ? `${PLATFORM_LABEL[platform]} post` : "Edit post"}
      description={source?.title}
      width={620}
      locked={changed}
      onClose={closeOverlay}
    >
      {!isNew && post.status === "posted" && (
        <div className="mb-5">
          <Segmented
            label="Section"
            value={tab}
            onChange={setTab}
            options={[
              ["post", "Details"],
              ["numbers", "Numbers"],
            ]}
          />
        </div>
      )}
      {tab === "numbers" ? (
        <PostNumbersForm post={post} synced={mirrored} />
      ) : (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {mirrored && (
            <p className="text-soft">
              This comes from {PLATFORM_LABEL[platform]}. Change it there and it updates here.
            </p>
          )}
          <div className="grid grid-cols-2 gap-4">
            <Field label="Channel">
              <select
                className="input"
                disabled={mirrored}
                value={draft.channelId}
                onChange={(e) => set({ channelId: e.target.value })}
              >
                {channels
                  .filter((c) => !c.archived || c.id === draft.channelId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name === PLATFORM_LABEL[c.platform] ? c.name : `${PLATFORM_LABEL[c.platform]}: ${c.name}`}
                      {c.language && ` (${languageName(c.language)})`}
                    </option>
                  ))}
              </select>
            </Field>
            <div className="field">
              <span>Status</span>
              <Segmented
                label="Status"
                disabled={mirrored}
                value={draft.status}
                onChange={(status) =>
                  set(status === "posted" ? wentLive(draft) : { status, publishAt: post.publishAt })
                }
                options={[
                  ["planned", "Planned"],
                  ["posted", "Posted"],
                ]}
              />
            </div>
          </div>
          <Field label={draft.status === "posted" ? "Posted on" : "Planned for"}>
            <input
              type="datetime-local"
              className="input"
              required={draft.status === "posted"}
              disabled={mirrored}
              value={draft.publishAt ?? ""}
              onChange={(e) => set({ publishAt: e.target.value.slice(0, 16) || null })}
            />
          </Field>
          {platform !== "x" && (
            <Field
              label="Title"
              hint={
                titleLimit && [...draft.title].length > titleLimit
                  ? `${[...draft.title].length} of ${titleLimit} characters. ${PLATFORM_LABEL[platform]} will cut it off.`
                  : undefined
              }
            >
              <input
                className="input"
                lang={language || undefined}
                readOnly={mirrored}
                value={draft.title}
                onChange={(e) => set({ title: e.target.value })}
              />
            </Field>
          )}
          <div className="relative">
            <Field
              label={platform === "youtube" ? "Description" : platform === "x" ? "Text" : "Caption and hashtags"}
              hint={captionLimit ? `${captionLength} of ${captionLimit} characters` : `${captionLength} characters`}
            >
              <textarea
                className="input h-36 leading-relaxed"
                lang={language || undefined}
                readOnly={mirrored}
                value={draft.caption}
                onChange={(e) => set({ caption: e.target.value })}
              />
            </Field>
            {draft.caption && (
              <IconButton
                label="Copy text"
                className="!absolute -top-1.5 right-0"
                onClick={() => void copyText(draft.caption, "Text")}
              >
                <Copy size={15} />
              </IconButton>
            )}
          </div>
          <Field label="Link">
            <input
              type="url"
              className="input"
              placeholder="https://"
              readOnly={mirrored}
              value={draft.url}
              onChange={(e) => set({ url: e.target.value })}
            />
          </Field>
          <div className="mt-1 flex items-center gap-2">
            {!isNew && (
              <>
                <IconButton
                  label="Delete post"
                  onClick={() => {
                    void deletePost(post.id);
                    closeOverlay();
                  }}
                >
                  <Trash2 size={17} />
                </IconButton>
                <IconButton
                  label="Open the video"
                  onClick={() => {
                    closeOverlay();
                    go({ name: "video", id: post.videoId });
                  }}
                >
                  <Clapperboard size={17} />
                </IconButton>
                {post.url && (
                  <IconButton label="Open the post" onClick={() => void act("open_url", { url: post.url })}>
                    <ExternalLink size={17} />
                  </IconButton>
                )}
              </>
            )}
            <Button className="ml-auto" onClick={closeOverlay}>
              {mirrored ? "Close" : "Cancel"}
            </Button>
            {!mirrored && (
              <Button type="submit" tone="primary" disabled={!isNew && !changed}>
                {isNew ? (draft.status === "posted" ? "Add post" : "Plan post") : "Save"}
              </Button>
            )}
          </div>
        </form>
      )}
    </Dialog>
  );
}

function PostNumbersForm({ post, synced }: { post: Post; synced: boolean }) {
  const { numbersByPost, channel } = useIndex();
  const rows = numbersByPost.get(post.id) ?? [];
  const { platform } = channel.get(post.channelId)!;
  const [day, setDay] = useState(dayKey());
  const [typed, setTyped] = useState<Partial<Record<keyof Metrics, string>>>({});
  const saved = rows.find((r) => r.day === day);
  const before = rows.filter((r) => r.day < day).at(-1);
  const values = Object.fromEntries(
    METRICS.map((key) => [
      key,
      typed[key] === undefined ? (saved?.[key] ?? null) : parseNumber(typed[key], DECIMAL.has(key)),
    ]),
  );
  const invalid = METRICS.some((key) => values[key] === undefined);
  const touched = Object.keys(typed).length > 0;

  async function submit() {
    const numbers = { ...emptyMetrics(), ...(values as unknown as Metrics), postId: post.id, day };
    if (await saveNumbers([numbers], [])) setTyped({});
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!invalid && touched) void submit();
      }}
    >
      <p className="mb-4 text-soft">
        {(synced && FILLED_IN[platform]) ||
          "Type the totals the platform shows. Leave a field empty if you don't have it."}
      </p>
      <div className="grid grid-cols-3 gap-4">
        <Field label="Day">
          <input
            type="date"
            className="input"
            required
            max={dayKey()}
            value={day}
            onChange={(e) => {
              if (e.target.value) setDay(e.target.value);
              setTyped({});
            }}
          />
        </Field>
        {METRICS.map((key) => (
          <Field key={key} label={LABELS[key]}>
            <input
              className="input tabular"
              inputMode="decimal"
              aria-invalid={values[key] === undefined}
              placeholder={before?.[key] != null ? formatNumber(before[key]) : ""}
              value={typed[key] ?? saved?.[key] ?? ""}
              onChange={(e) => setTyped({ ...typed, [key]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      <div className="mt-5 flex items-center justify-end gap-3">
        {invalid && <span className="text-late">Use plain numbers, like 1234 or 12.5k.</span>}
        <Button type="submit" tone="primary" disabled={!touched || invalid}>
          Save numbers
        </Button>
      </div>
      {rows.length > 0 && (
        <table className="mt-5">
          <thead>
            <tr>
              <th>Day</th>
              <th>Views</th>
              <th>Likes</th>
              <th>Comments</th>
              <th>
                <span className="sr-only">Delete</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {[...rows].reverse().map((r) => (
              <tr key={r.day}>
                <td>{formatDay(r.day)}</td>
                <td>{formatNumber(r.views)}</td>
                <td>{formatNumber(r.likes)}</td>
                <td>{formatNumber(r.comments)}</td>
                <td className="w-10 !py-1">
                  <IconButton
                    label={`Delete the numbers from ${formatDay(r.day)}`}
                    onClick={() => void write("delete_post_numbers", { postId: post.id, day: r.day })}
                  >
                    <Trash2 size={15} />
                  </IconButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </form>
  );
}
