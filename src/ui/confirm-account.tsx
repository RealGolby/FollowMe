import clsx from "clsx";
import { ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";

import { act, closeOverlay, useWorkspace, write } from "@/app/store";
import { syncChannels } from "@/app/sync";
import { suggestProject } from "@/domain/links";
import { formatNumber } from "@/domain/numbers";
import type { Channel, Platform } from "@/domain/types";
import { Button, Field, PlatformGlyph } from "@/ui/kit";

/** A channel on the platform, as the sign-in found it. */
export interface Account {
  id: string;
  title: string;
  handle: string;
  followers: number | null;
  videos: number;
}

const WORDS: Partial<Record<Platform, { followers: string; videos: string; import: string }>> = {
  youtube: {
    followers: "subscribers",
    videos: "public videos",
    import:
      "Its public and scheduled videos are added to FollowMe. Posts you already have here are matched, not doubled.",
  },
  tiktok: {
    followers: "followers",
    videos: "videos",
    import:
      "Its public videos are added to FollowMe. A TikTok with the same title as one of your Shorts becomes a second post of that video.",
  },
  instagram: {
    followers: "followers",
    videos: "posts",
    import:
      "Its Reels and other videos are added to FollowMe, photos are not. A Reel with the same title as one of your Shorts becomes a second post of that video.",
  },
};

/** The last step before a channel is connected: is it the right one, and where do its videos go? */
export function ConfirmAccount({
  channel,
  accounts,
  command,
  other,
  onOther,
}: {
  channel: Channel;
  accounts: Account[];
  command: string;
  other: string;
  onOther: () => void;
}) {
  const ws = useWorkspace();
  const [picked, setPicked] = useState(accounts[0]!.id);
  const [project, setProject] = useState(() => suggestProject(channel, ws) ?? "");
  const [busy, setBusy] = useState(false);
  const words = WORDS[channel.platform]!;
  async function connect() {
    setBusy(true);
    if (await write(command, { channelId: channel.id, accountId: picked, projectId: project || null })) {
      closeOverlay();
      void syncChannels([channel.id]);
    } else setBusy(false);
  }
  return (
    <>
      <div className="grid gap-2" role={accounts.length > 1 ? "radiogroup" : undefined} aria-label="Account">
        {accounts.map((account) => (
          <label
            key={account.id}
            className={clsx("surface flex items-center gap-4 p-4", accounts.length > 1 && "cursor-pointer")}
          >
            <PlatformGlyph platform={channel.platform} size={44} muted={picked !== account.id} />
            <span className="min-w-0 flex-1">
              <b className="block truncate text-lg">{account.title}</b>
              <span className="text-soft">
                {[
                  account.handle,
                  account.followers !== null && `${formatNumber(account.followers)} ${words.followers}`,
                  `${formatNumber(account.videos)} ${words.videos}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            {accounts.length > 1 && (
              <input
                type="radio"
                name="account"
                className="size-4 flex-none accent-white"
                checked={picked === account.id}
                onChange={() => setPicked(account.id)}
              />
            )}
          </label>
        ))}
      </div>
      <p className="my-5 text-soft">{words.import}</p>
      <Field label="Add its videos to">
        <select className="input" value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">No project</option>
          {ws.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="mt-6 flex justify-end gap-2">
        <Button className="mr-auto" disabled={busy} onClick={onOther}>
          {other}
        </Button>
        <Button tone="primary" disabled={busy} onClick={() => void connect()}>
          Connect and import
        </Button>
      </div>
    </>
  );
}

/** Opens a page the setup needs in the browser. */
export function WebPage({ url, children }: { url: string; children: ReactNode }) {
  return (
    <Button small className="!justify-start" onClick={() => void act("open_url", { url })}>
      <ExternalLink size={14} />
      {children}
    </Button>
  );
}
