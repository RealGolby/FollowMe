import { useState } from "react";

import { closeOverlay, saveNumbers, useIndex, useInScope, useWorkspace } from "@/app/store";
import { dayKey, formatDay } from "@/domain/dates";
import { emptyMetrics, formatNumber, latest, parseNumber } from "@/domain/numbers";
import type { Metrics } from "@/domain/types";
import { Button, Dialog, Field, PlatformGlyph } from "@/ui/kit";

const COLUMNS: [keyof Metrics, string][] = [
  ["views", "Views"],
  ["likes", "Likes"],
  ["comments", "Comments"],
  ["shares", "Shares"],
  ["saves", "Saves"],
];
const FIRST = 12;

/** One quick pass over every channel and recent post. Empty fields are left as they were. */
export function NumbersDialog() {
  const { channels, posts } = useWorkspace();
  const { video, channel, numbersByPost, numbersByChannel, youtube } = useIndex();
  const inScope = useInScope();
  const [day, setDay] = useState(dayKey());
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [all, setAll] = useState(false);

  // A connected channel fills in its own numbers.
  const manual = channels.filter((c) => !c.archived && !youtube.has(c.id));
  const posted = posts
    .filter((p) => p.status === "posted" && inScope(p.videoId) && !(p.externalId && youtube.has(p.channelId)))
    .reverse();
  const visible = all ? posted : posted.slice(0, FIRST);
  const parsed = Object.fromEntries(Object.entries(typed).map(([key, text]) => [key, parseNumber(text)]));
  const invalid = Object.values(parsed).includes(undefined);
  const filled = Object.values(parsed).some((v) => v != null);

  const cell = (key: string, label: string, last: number | null | undefined) => (
    <input
      className="number-input"
      inputMode="numeric"
      aria-label={label}
      aria-invalid={key in parsed && parsed[key] === undefined}
      placeholder={last == null ? "" : formatNumber(last)}
      value={typed[key] ?? ""}
      onChange={(e) => setTyped({ ...typed, [key]: e.target.value })}
    />
  );

  async function submit() {
    const followers = channels
      .filter((c) => parsed[c.id] != null)
      .map((c) => ({ channelId: c.id, day, followers: parsed[c.id]! }));
    const numbers = posted
      .filter((p) => COLUMNS.some(([key]) => parsed[`${p.id}.${key}`] != null))
      .map((p) => {
        const row = { ...emptyMetrics(), ...numbersByPost.get(p.id)?.find((r) => r.day === day), postId: p.id, day };
        for (const [key] of COLUMNS) row[key] = parsed[`${p.id}.${key}`] ?? row[key];
        return row;
      });
    if (await saveNumbers(numbers, followers)) closeOverlay();
  }

  return (
    <Dialog
      title="Update numbers"
      description={`Type the current totals. The grey numbers are the last ones you saved.${
        youtube.size ? " Connected YouTube channels update by themselves." : ""
      }`}
      width={920}
      locked={filled || invalid}
      onClose={closeOverlay}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (filled && !invalid) void submit();
        }}
      >
        <div className="mb-6 w-44">
          <Field label="Day">
            <input
              type="date"
              className="input"
              required
              max={dayKey()}
              value={day}
              onChange={(e) => e.target.value && setDay(e.target.value)}
            />
          </Field>
        </div>
        <h3 className="mb-2 text-base">Followers and subscribers</h3>
        <div className="mb-7 grid grid-cols-2 gap-x-8 gap-y-2">
          {manual.map((c) => (
            <div key={c.id} className="flex items-center gap-3">
              <PlatformGlyph platform={c.platform} size={30} />
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              <span className="w-28">
                {cell(c.id, `Followers of ${c.name}`, numbersByChannel.get(c.id)?.at(-1)?.followers)}
              </span>
            </div>
          ))}
        </div>
        <h3 className="text-base">Posts</h3>
        {!posted.length ? (
          <p className="mt-1 text-soft">
            {youtube.size ? "No other posts to update." : "Posts you mark as posted will be listed here."}
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Post</th>
                {COLUMNS.map(([key, label]) => (
                  <th key={key}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((p) => {
                const last = latest(numbersByPost.get(p.id));
                const { platform, name } = channel.get(p.channelId)!;
                const title = p.title || video.get(p.videoId)!.title;
                return (
                  <tr key={p.id}>
                    <td className="max-w-0 !pl-0" style={{ width: "40%" }}>
                      <span className="flex items-center gap-3">
                        <PlatformGlyph platform={platform} size={30} />
                        <span className="min-w-0">
                          <span className="block truncate">{title}</span>
                          <small className="text-faint">
                            {name}, {formatDay(p.publishAt!)}
                          </small>
                        </span>
                      </span>
                    </td>
                    {COLUMNS.map(([key, label]) => (
                      <td key={key} className="!px-1">
                        {cell(`${p.id}.${key}`, `${label} of ${title} on ${name}`, last[key])}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {posted.length > visible.length && (
          <Button tone="quiet" small className="mt-2" onClick={() => setAll(true)}>
            Show {posted.length - visible.length} older posts
          </Button>
        )}
        <div className="sticky -bottom-6 -mx-6 mt-4 -mb-6 flex items-center justify-end gap-3 bg-[var(--popover)] px-6 py-4">
          {invalid && <span className="text-late">Use plain numbers, like 1234 or 12.5k.</span>}
          <Button onClick={closeOverlay}>Cancel</Button>
          <Button type="submit" tone="primary" disabled={!filled || invalid}>
            Save numbers
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
