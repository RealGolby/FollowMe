import { describe, expect, it } from "vitest";

import { addDays, daysBetween, formatDay, formatMoment, monthDays, dayKey } from "./dates";
import { filterBy } from "./filter";
import {
  emptyMetrics,
  followersGained,
  groupBy,
  latest,
  parseNumber,
  readSort,
  sortRows,
  ticks,
  viewsGained,
  type ViewsRow,
} from "./numbers";
import {
  countWords,
  formatDuration,
  scriptWords,
  seconds,
  splitScenes,
  spokenText,
  withoutNotes,
  written,
} from "./script";
import type { Channel, Link, Post, PostNumbers, Project, Video, VideoFile } from "./types";
import { baseName, fileName, formatLength, formatSize, suggestVideos, withoutHashtags } from "./files";
import { isDue, suggestProject } from "./links";

const row = (day: string, values: Partial<PostNumbers>): PostNumbers => ({
  ...emptyMetrics(),
  postId: "p",
  day,
  ...values,
});
const post = (publishAt: string): Post => ({
  id: "p",
  videoId: "v",
  channelId: "c",
  status: "posted",
  publishAt,
  title: "",
  caption: "",
  url: "",
});

describe("scripts", () => {
  it("splits pasted text on blank lines and keeps single line breaks", () => {
    const scenes = splitScenes("Ahoj všichni!\r\nDneska stavíme.\r\n\r\n\r\n  Druhá scéna  \n \n");
    expect(scenes.map((s) => s.spoken)).toEqual(["Ahoj všichni!\nDneska stavíme.", "Druhá scéna"]);
    expect(new Set(scenes.map((s) => s.id)).size).toBe(2);
  });

  it("counts words and estimates the length", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("  Příšerně  žluťoučký\nkůň ")).toBe(3);
    expect(seconds(150)).toBe(60);
    expect(formatDuration(42)).toBe("42 s");
    expect(formatDuration(60)).toBe("1 min");
    expect(formatDuration(95)).toBe("1 min 35 s");
  });

  it("copies spoken lines without the notes, and skips empty scenes", () => {
    const [a, b] = splitScenes("One\n\nTwo");
    const scenes = [a!, { id: "x", spoken: " ", visual: "", onScreen: "" }, { ...b!, visual: "Drone shot" }];
    expect(spokenText({ text: "", scenes })).toBe("One\n\nTwo");
    expect(written({ text: "", scenes })).toBe("One\n\nTwo\n(Drone shot)");
  });

  it("leaves notes in brackets out of what you say", () => {
    const text = "Nebo proč?\n(zeptat se chatgpt)\nEhm (pauza) no\n(strih) [velký nápis]\nNa minehubu\n\n(konec)";
    expect(withoutNotes(text)).toBe("Nebo proč?\nEhm no\nNa minehubu");
    expect(scriptWords({ text, scenes: [] })).toBe(6);
    expect(written({ text, scenes: [] })).toBe(text);
    // Smileys aren't brackets around half of the script.
    expect(withoutNotes("smutné :( a dál\nveselé :)")).toBe("smutné :( a dál\nveselé :)");
  });

  it("goes from text to scenes and back without losing a word", () => {
    const text = "První řádek\ndruhý (strih)\n\nDalší scéna";
    expect(written({ text: "", scenes: splitScenes(text) })).toBe(text);
  });
});

describe("files", () => {
  const file = (name: string, modified: string, videoId: string | null = null) =>
    ({ path: `C:\\Videos\\${name}`, size: 1, modified, videoId }) as VideoFile;
  const video = (id: string) => ({ id }) as Video;
  const upload = (videoId: string, publishAt: string, status = "posted") => ({ videoId, publishAt, status }) as Post;

  it("suggests the upload that came right after a file was finished", () => {
    const files = [
      file("News.mp4", "2026-11-15T03:51:10"),
      file("Timeline 1.mp4", "2026-11-15T03:24:00"),
      file("Test.mp4", "2026-11-11T13:54:00"),
      file("Shorts9.mp4", "2026-12-22T01:47:30"),
      file("Same minute.mp4", "2026-12-01T10:00:59"),
      file("Known.mp4", "2026-12-05T10:00:00", "known"),
      file("Known again.mp4", "2026-12-05T10:01:00"),
    ];
    const posts = [
      upload("news", "2026-11-15T09:00"),
      upload("turrets", "2026-12-22T01:52"),
      // The same video on a second platform a day later doesn't matter.
      upload("turrets", "2026-12-23T12:00"),
      upload("quick", "2026-12-01T10:00"),
      upload("known", "2026-12-05T10:05"),
      upload("later", "2026-11-11T14:00", "planned"),
    ];
    const found = suggestVideos(files, posts, ["news", "turrets", "quick", "known", "later"].map(video));
    expect([...found].map(([path, id]) => [fileName(path), id]).sort()).toEqual([
      ["News.mp4", "news"],
      ["Same minute.mp4", "quick"],
      ["Shorts9.mp4", "turrets"],
    ]);
  });

  it("shows names, sizes and lengths", () => {
    expect(withoutHashtags("Toto je nejlepší update 🍄#czsk #minecraft  #mc")).toBe("Toto je nejlepší update 🍄");
    expect(withoutHashtags("#shorts")).toBe("#shorts");
    expect(baseName("C:\\a.b\\Hrad v1.2.mp4")).toBe("Hrad v1.2");
    expect([formatSize(1_786_100_000), formatSize(48_100_000), formatSize(3_000_000)]).toEqual(["1.7 GB", "46 MB", "2.9 MB"]);
    expect([formatLength(41.4), formatLength(59.6), formatLength(3725)]).toEqual(["0:41", "1:00", "1:02:05"]);
  });
});

describe("filter", () => {
  const byId = <T extends { id: string }>(items: Partial<T>[]) => new Map(items.map((i) => [i.id!, i as T]));
  const video = byId<Video>([
    { id: "czech", projectId: "main", format: "short" },
    { id: "english", projectId: "english", format: "short" },
    { id: "both", projectId: "main", format: "long" },
    { id: "idea", projectId: "english", format: "long" },
    { id: "old", projectId: "main", format: "short", archived: true },
  ]);
  const on = (videoId: string, channelId: string) => ({ videoId, channelId }) as Post;
  const posts = [on("czech", "cz"), on("english", "en"), on("both", "cz"), on("both", "en")];
  const shown = (hidden: string[], projectId: string | null = null, format: "all" | "short" | "long" = "all") => {
    const hide = (id: string) => ({ id, archived: hidden.includes(id) });
    const postsByVideo = groupBy(posts, (p) => p.videoId);
    const index = { video, project: byId<Project>(["main", "english"].map(hide)), channel: byId<Channel>(["cz", "en"].map(hide)), postsByVideo };
    const { inScope, postInScope } = filterBy(index, { projectId, format });
    return [[...video.keys()].filter(inScope).join(), posts.filter(postInScope).map((p) => `${p.videoId}/${p.channelId}`).join(), inScope(null)];
  };

  it("hides a channel with its posts, but not a video that is also elsewhere", () => {
    expect(shown([])).toEqual(["czech,english,both,idea", "czech/cz,english/en,both/cz,both/en", true]);
    expect(shown(["en"])).toEqual(["czech,both,idea", "czech/cz,both/cz", true]);
    expect(shown(["english"])).toEqual(["czech,both", "czech/cz,both/cz,both/en", true]);
    expect(shown(["en", "english"])).toEqual(["czech,both", "czech/cz,both/cz", true]);
  });

  it("combines with the project in the sidebar and the format", () => {
    expect(shown(["en"], "main", "long")).toEqual(["both", "both/cz", false]);
    expect(shown([], null, "short")).toEqual(["czech,english", "czech/cz,english/en", false]);
  });
});

describe("dates", () => {
  it("steps over month ends and clock changes", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(daysBetween("2026-10-24", "2026-10-26")).toBe(2);
  });

  it("shows whole weeks starting on Monday", () => {
    const days = monthDays(new Date(2026, 11, 10));
    expect(days.length % 7).toBe(0);
    expect(days[0]!.getDay()).toBe(1);
    expect(days.map((d) => dayKey(d))).toContain("2026-12-31");
  });

  it("names nearby days", () => {
    expect(formatDay("2026-12-23", "2026-12-23")).toBe("Today");
    expect(formatDay("2026-12-22", "2026-12-23")).toBe("Yesterday");
    expect(formatDay("2026-12-26", "2026-12-23")).toBe("Saturday");
    expect(formatDay("2027-01-05", "2026-12-23")).toBe("5 Jan 2027");
    expect(formatMoment("2026-12-24T18:00", "2026-12-23")).toBe("Tomorrow, 18:00");
  });
});

describe("numbers", () => {
  it("keeps an earlier value when a later day leaves it blank", () => {
    const now = latest([row("2026-12-01", { views: 100, avgWatched: 61.5 }), row("2026-12-08", { views: 180 })]);
    expect(now.views).toBe(180);
    expect(now.avgWatched).toBe(61.5);
    expect(now.likes).toBeNull();
    expect(latest().views).toBeNull();
  });

  it("counts only views added inside the range", () => {
    const rows = [
      row("2026-12-01", { views: 1000 }),
      row("2026-12-10", { views: 1300 }),
      row("2026-12-20", { views: 1450 }),
    ];
    const old = post("2026-06-01T18:00");
    expect(viewsGained(old, rows, "2026-12-05")).toBe(450);
    expect(viewsGained(old, rows, "2026-11-01")).toBe(450);
    expect(viewsGained(old, rows, "2026-12-21")).toBeNull();
    expect(viewsGained(old, rows.slice(0, 1), "2026-11-01")).toBeNull();
    expect(viewsGained(post("2026-11-30T18:00"), rows.slice(0, 1), "2026-11-01")).toBe(1000);
  });

  it("compares followers with the last count before the range", () => {
    const rows = [
      { channelId: "c", day: "2026-12-01", followers: 500 },
      { channelId: "c", day: "2026-12-20", followers: 540 },
    ];
    expect(followersGained(rows, "2026-12-10")).toBe(40);
    expect(followersGained(rows, "2026-11-01")).toBe(40);
    expect(followersGained(rows.slice(0, 1), "2026-11-01")).toBeNull();
    expect(followersGained(rows, "2026-12-21")).toBeNull();
  });

  it("reads numbers the way the apps show them", () => {
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("1 234")).toBe(1234);
    expect(parseNumber("1,234")).toBe(1234);
    expect(parseNumber("1.234.567")).toBe(1234567);
    expect(parseNumber("12.5k")).toBe(12500);
    expect(parseNumber("1,2M")).toBe(1200000);
    expect(parseNumber("4,5 %", true)).toBe(4.5);
    expect(parseNumber("61.25", true)).toBe(61.25);
    expect(parseNumber("12.5")).toBeUndefined();
    expect(parseNumber("lots")).toBeUndefined();
  });

  it("picks round axis steps that cover the data", () => {
    expect(ticks(0, 950)).toEqual([0, 500, 1000]);
    expect(ticks(0, 3)).toEqual([0, 1, 2, 3]);
    expect(ticks(0, 0)[0]).toBe(0);
    const near = ticks(5120, 5380);
    expect(near[0]!).toBeLessThanOrEqual(5120);
    expect(near.at(-1)!).toBeGreaterThanOrEqual(5380);
  });
});

describe("YouTube", () => {
  it("syncs once an hour and leaves a signed-out channel alone", () => {
    const now = new Date("2026-12-23T12:00:00").getTime();
    const link = { syncedAt: "2026-12-23T10:59:00", signedOut: false } as Link;
    expect(isDue(link, 0, now)).toBe(true);
    expect(isDue({ ...link, syncedAt: "2026-12-23T11:30:00" }, 0, now)).toBe(false);
    expect(isDue({ ...link, syncedAt: null }, 0, now)).toBe(true);
    // It failed ten minutes ago, for example because the PC is offline.
    expect(isDue(link, now - 600_000, now)).toBe(false);
    expect(isDue({ ...link, signedOut: true }, 0, now)).toBe(false);
  });

  it("suggests the project a channel already posts to", () => {
    const channels = ["tiktok", "youtube", "youtube", "youtube"].map(
      (platform, i) => ({ id: `c${i}`, platform, name: ["TikTok", "Main", "English", "attheria"][i] }) as Channel,
    );
    const projects = ["MineHub", "Attheria", "English Minecraft"].map((name, i) => ({ id: `p${i}`, name }) as Project);
    const videos = [{ id: "v", projectId: "p2" } as Video];
    const none = { channels, projects, videos, posts: [] };
    expect(channels.slice(1).map((c) => suggestProject(c, none))).toEqual(["p0", "p1", "p1"]);
    expect(suggestProject(channels[1]!, { ...none, posts: [{ videoId: "v", channelId: "c1" } as Post] })).toBe("p2");
    expect(suggestProject(channels[1]!, { ...none, projects: [] })).toBeNull();
  });
});

describe("sorting the table of views", () => {
  const row = (uploaded: string, total: number | null, tiktok?: number | null): ViewsRow => ({
    uploaded,
    total,
    byPlatform: new Map(tiktok === undefined ? [] : [["tiktok", tiktok]]),
  });
  const rows = [
    row("2026-10-18T23:41", 900, 5),
    row("2026-12-22T01:52", 20),
    row("2025-03-08T14:18", null, null),
    row("2026-12-22T09:00", 900, 70),
  ];
  const order = (text: string | null) => sortRows(rows, readSort(text)).map((r) => rows.indexOf(r)).join("");

  it("sorts both ways and keeps videos without a value at the end", () => {
    expect([order("uploaded down"), order("uploaded up")]).toEqual(["3102", "2013"]);
    expect([order("total down"), order("total up")]).toEqual(["3012", "1302"]);
    expect([order("tiktok down"), order("tiktok up")]).toEqual(["3012", "0312"]);
  });
  it("starts with the most views and ignores a choice it doesn't know", () => {
    expect([null, "", "nonsense down"].map(readSort)).toEqual(Array(3).fill({ by: "total", down: true }));
  });
});
