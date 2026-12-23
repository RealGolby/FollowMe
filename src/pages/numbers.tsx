import clsx from "clsx";
import { ArrowDown, ArrowUp, PenLine } from "lucide-react";
import { useState } from "react";

import { go, openOverlay, useApp, useFilter, useIndex, useWorkspace } from "@/app/store";
import { addDays, dayKey, formatDay, formatMoment } from "@/domain/dates";
import {
  followersGained,
  formatChange,
  formatCompact,
  formatNumber,
  groupBy,
  latest,
  latestFollowers,
  readSort,
  sortRows,
  sumKnown,
  viewsGained,
  type Sort,
} from "@/domain/numbers";
import { PLATFORM_LABEL, PLATFORMS, type Platform } from "@/domain/types";
import { FilterHint, FilterMenu } from "@/ui/filter-menu";
import { Button, Empty, PlatformGlyph, Segmented } from "@/ui/kit";
import { TrendChart } from "@/ui/trend-chart";
import { SyncAll } from "@/ui/sync-status";

type Range = "7" | "28" | "90" | "365";
const FIRST = 50;
const SORT_KEY = "numbers-sort";

export function NumbersPage() {
  const { channels, posts, videos, links } = useWorkspace();
  const { numbersByPost, numbersByChannel, channel } = useIndex();
  const projectId = useApp((s) => s.projectId);
  const { postInScope } = useFilter();
  const [range, setRange] = useState<Range>("28");
  const [all, setAll] = useState(false);
  const [sort, setSort] = useState(() => readSort(localStorage.getItem(SORT_KEY)));
  const from = addDays(dayKey(), -Number(range));

  const posted = posts.filter((p) => p.status === "posted" && postInScope(p));
  const totalViews = sumKnown(posted.map((p) => latest(numbersByPost.get(p.id)).views));
  const gained = sumKnown(posted.map((p) => viewsGained(p, numbersByPost.get(p.id), from)));
  const published = posted.filter((p) => p.publishAt!.slice(0, 10) >= from).length;

  // Inside a project, only the channels it posts to are worth showing.
  const usedChannels = new Set(posted.map((p) => p.channelId));
  const visibleChannels = channels.filter((c) => !c.archived && (projectId === null || usedChannels.has(c.id)));
  const newFollowers = sumKnown(visibleChannels.map((c) => followersGained(numbersByChannel.get(c.id), from)));

  const platforms = PLATFORMS.filter((p) => posted.some((x) => channel.get(x.channelId)!.platform === p));
  const postedByVideo = groupBy(posted, (p) => p.videoId);
  const found = videos
    .map((v) => {
      const byPlatform = new Map<Platform, number | null>();
      const uploads = postedByVideo.get(v.id) ?? [];
      const uploaded = uploads.map((p) => p.publishAt!).sort()[0] ?? "";
      for (const platform of platforms) {
        const own = uploads.filter((p) => channel.get(p.channelId)!.platform === platform);
        if (own.length) byPlatform.set(platform, sumKnown(own.map((p) => latest(numbersByPost.get(p.id)).views)));
      }
      return { video: v, uploaded, byPlatform, total: sumKnown([...byPlatform.values()]) };
    })
    .filter((r) => r.byPlatform.size > 0);
  // The saved platform can be missing here, for example when its channel is hidden.
  const known = sort.by === "uploaded" || sort.by === "total" || platforms.includes(sort.by);
  const shown: Sort = known ? sort : { by: "total", down: true };
  const rows = sortRows(found, shown);
  function sortBy(by: Sort["by"]) {
    const next = { by, down: shown.by === by ? !shown.down : true };
    setSort(next);
    localStorage.setItem(SORT_KEY, `${by} ${next.down ? "down" : "up"}`);
  }
  const updated = posted
    .flatMap((p) => numbersByPost.get(p.id) ?? [])
    .reduce((day, r) => (r.day > day ? r.day : day), "");
  const synced = links.reduce((at, l) => (l.syncedAt && l.syncedAt > at ? l.syncedAt : at), "");
  const max = Math.max(1, ...rows.flatMap((r) => [...r.byPlatform.values()].map((v) => v ?? 0)));

  return (
    <>
      <header className="page-head">
        <h1>Numbers</h1>
        <FilterMenu />
        <Segmented
          label="Period"
          value={range}
          onChange={setRange}
          options={[
            ["7", "7 days"],
            ["28", "28 days"],
            ["90", "90 days"],
            ["365", "Year"],
          ]}
        />
        <SyncAll />
        <Button tone="primary" onClick={() => openOverlay({ name: "numbers" })}>
          <PenLine size={16} />
          Update numbers
        </Button>
      </header>

      <div className="mb-10 grid grid-cols-4 gap-6">
        <Stat label="Views in total" value={formatCompact(totalViews)} />
        <Stat label={`New views in ${range} days`} value={gained === null ? "–" : formatChange(gained)} />
        <Stat
          label={`New followers in ${range} days`}
          value={newFollowers === null ? "–" : formatChange(newFollowers)}
        />
        <Stat label={`Posts in ${range} days`} value={String(published)} />
      </div>

      <h2 className="mb-3 text-lg">Followers</h2>
      <div className="mb-10 grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-3">
        {visibleChannels.map((c) => {
          const history = numbersByChannel.get(c.id) ?? [];
          const change = followersGained(history, from);
          return (
            <section key={c.id} className="surface p-4" aria-label={c.name}>
              <header className="flex items-center gap-3">
                <PlatformGlyph platform={c.platform} size={32} />
                <span className="min-w-0 flex-1 truncate font-semibold">{c.name}</span>
                <span className="text-right">
                  <b className="block text-lg leading-tight">{formatCompact(latestFollowers(history))}</b>
                  {change !== null && <small className="text-soft">{formatChange(change)}</small>}
                </span>
              </header>
              <TrendChart
                label={`Followers of ${c.name}`}
                points={history.filter((h) => h.day >= from).map((h) => ({ day: h.day, value: h.followers }))}
              />
            </section>
          );
        })}
      </div>

      <h2 className="mb-1 text-lg">Views per video</h2>
      {!rows.length ? (
        <>
          <Empty title="No posted videos here">
            Mark a post as posted and add its views. You'll see here which platform each video did best on.
          </Empty>
          <FilterHint />
        </>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Video</th>
              <SortHead label="Uploaded" by="uploaded" sort={shown} onSort={sortBy} />
              {platforms.map((p) => (
                <SortHead key={p} label={PLATFORM_LABEL[p]} by={p} sort={shown} onSort={sortBy} />
              ))}
              <SortHead label="Total" by="total" sort={shown} onSort={sortBy} />
            </tr>
          </thead>
          <tbody>
            {(all ? rows : rows.slice(0, FIRST)).map(({ video, uploaded, byPlatform, total }) => (
              <tr key={video.id}>
                <td className="w-[36%] max-w-0">
                  <button
                    type="button"
                    className="block max-w-full truncate text-left font-semibold hover:underline"
                    onClick={() => go({ name: "video", id: video.id })}
                  >
                    {video.title}
                  </button>
                </td>
                <td className="whitespace-nowrap text-soft" title={formatMoment(uploaded)}>
                  {formatDay(uploaded)}
                </td>
                {platforms.map((p) => {
                  const views = byPlatform.get(p);
                  return (
                    <td
                      key={p}
                      title={views == null ? undefined : `${formatNumber(views)} views on ${PLATFORM_LABEL[p]}`}
                    >
                      {views === undefined ? (
                        <span className="text-faint">Not posted</span>
                      ) : views === null ? (
                        <span className="text-faint">No numbers</span>
                      ) : (
                        <>
                          {formatCompact(views)}
                          <span className="mt-1.5 flex justify-end">
                            <i
                              className="h-1.5 rounded-l-[3px] bg-[var(--chart)]"
                              style={{ width: `max(2px, ${(views / max) * 100}%)` }}
                            />
                          </span>
                        </>
                      )}
                    </td>
                  );
                })}
                <td className="font-semibold">{formatCompact(total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!all && rows.length > FIRST && (
        <Button tone="quiet" small className="mt-2" onClick={() => setAll(true)}>
          Show {rows.length - FIRST} more videos
        </Button>
      )}
      {updated && (
        <p className="mt-4 text-[13px] text-faint">
          {synced ? `Last synced: ${formatMoment(synced)}` : `Last updated: ${formatDay(updated)}`}
        </p>
      )}
    </>
  );
}

/** The first click sorts newest or most first, the next one turns it around. */
function SortHead({
  label,
  by,
  sort,
  onSort,
}: {
  label: string;
  by: Sort["by"];
  sort: Sort;
  onSort: (by: Sort["by"]) => void;
}) {
  const active = sort.by === by;
  const Arrow = sort.down ? ArrowDown : ArrowUp;
  return (
    <th aria-sort={active ? (sort.down ? "descending" : "ascending") : undefined}>
      <button
        type="button"
        className={clsx("inline-flex items-center gap-1 align-top hover:text-ink", active && "text-ink")}
        onClick={() => onSort(by)}
      >
        {active && <Arrow size={13} aria-hidden />}
        {label}
      </button>
    </th>
  );
}

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <b>{value}</b>
      <span className="text-soft">{label}</span>
    </div>
  );
}
