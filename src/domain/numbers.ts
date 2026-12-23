import type { ChannelNumbers, Metrics, Post, PostNumbers } from "./types";

export const METRICS: (keyof Metrics)[] = [
  "views",
  "likes",
  "comments",
  "shares",
  "saves",
  "followersGained",
  "watchHours",
  "avgWatched",
  "clickRate",
];

export const emptyMetrics = (): Metrics => ({
  views: null,
  likes: null,
  comments: null,
  shares: null,
  saves: null,
  followersGained: null,
  watchHours: null,
  avgWatched: null,
  clickRate: null,
});

export function groupBy<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

/** Newest known value of each metric. A field left blank on a later day keeps its earlier value. */
export function latest(rows: PostNumbers[] = []): Metrics {
  const result = emptyMetrics();
  for (const row of rows) for (const key of METRICS) if (row[key] !== null) result[key] = row[key];
  return result;
}

/**
 * Views added since `from`. Null when there is nothing to compare with, because an old post whose
 * first entry is inside the range would otherwise count its whole history as new.
 */
export function viewsGained(post: Post, rows: PostNumbers[] = [], from: string): number | null {
  const known = rows.filter((r) => r.views !== null);
  const last = known.at(-1);
  if (!last || last.day < from) return null;
  const before = known.filter((r) => r.day < from).at(-1);
  if (before) return last.views! - before.views!;
  if (post.publishAt && post.publishAt.slice(0, 10) >= from) return last.views!;
  return known.length > 1 ? last.views! - known[0]!.views! : null;
}

export const latestFollowers = (rows: ChannelNumbers[] = []) => rows.at(-1)?.followers ?? null;

export function followersGained(rows: ChannelNumbers[] = [], from: string): number | null {
  const last = rows.at(-1);
  if (!last || last.day < from) return null;
  const base = rows.filter((r) => r.day < from).at(-1) ?? rows[0]!;
  return base === last ? null : last.followers - base.followers;
}

export const sumKnown = (values: (number | null)[]) => {
  const known = values.filter((v): v is number => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};

const full = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export const formatNumber = (n: number | null) => (n === null ? "–" : full.format(n));
export const formatCompact = (n: number | null) =>
  n === null ? "–" : Math.abs(n) < 10_000 ? full.format(n) : short.format(n);
export const formatChange = (n: number) => (n > 0 ? "+" : "") + formatCompact(n);

/** Reads what people type: "1 234", "1,234", "12.5k", "4,5". Undefined means it isn't a number. */
export function parseNumber(text: string, decimals = false): number | null | undefined {
  let value = text
    .trim()
    .toLowerCase()
    .replace(/[\s\u00a0%]/g, "");
  if (!value) return null;
  const unit = value.endsWith("k") ? 1e3 : value.endsWith("m") ? 1e6 : 1;
  if (unit > 1) value = value.slice(0, -1);
  value =
    unit > 1 || decimals
      ? /,\d{3}(\D|$)/.test(value) && value.includes(".")
        ? value.replace(/,/g, "")
        : value.replace(",", ".")
      : value.replace(/[.,](?=\d{3}(\D|$))/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(value)) return undefined;
  const number = Number(value) * unit;
  if (decimals) return number;
  const rounded = Math.round(number);
  return Math.abs(number - rounded) < 1e-6 ? rounded : undefined;
}

/** Evenly spaced round axis values from zero (or near the minimum) up past the maximum. */
export function ticks(min: number, max: number, count = 4) {
  const span = max - min || Math.max(1, max);
  const raw = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= raw)!,
  );
  const result = [];
  for (let v = Math.floor(min / step) * step; ; v += step) {
    result.push(v);
    if (v >= max) return result;
  }
}
