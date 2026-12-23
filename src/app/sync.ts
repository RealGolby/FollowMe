import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

import { errorText, refresh, useApp } from "@/app/store";
import { isDue } from "@/domain/links";
import { PLATFORM_LABEL, type Channel } from "@/domain/types";

interface SyncResult {
  added: number;
  linked: number;
  warning: string | null;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** When each channel was last tried, so a failing one isn't asked again every few minutes. */
const tried = new Map<string, number>();

function setSyncing(id: string, on: boolean) {
  const others = useApp.getState().syncing.filter((c) => c !== id);
  useApp.setState({ syncing: on ? [...others, id] : others });
}

const find = (id: string): Channel | undefined => useApp.getState().ws?.channels.find((c) => c.id === id);

/** Runs outside the write queue, so typing is saved as usual while a platform answers. */
export async function syncChannels(channelIds: string[], quiet = false) {
  const platforms = [...new Set(channelIds.map((id) => find(id)?.platform))];
  const only = platforms.length === 1 && platforms[0] ? PLATFORM_LABEL[platforms[0]] : null;
  const total = { added: 0, linked: 0 };
  let problem = false;
  for (const id of channelIds) {
    if (useApp.getState().syncing.includes(id)) continue;
    tried.set(id, Date.now());
    setSyncing(id, true);
    try {
      const result = await invoke<SyncResult>("sync_channel", { channelId: id });
      total.added += result.added;
      total.linked += result.linked;
      if (result.warning) {
        problem = true;
        if (!quiet) toast.warning(result.warning);
      }
    } catch (error) {
      problem = true;
      if (!quiet) toast.error(`${find(id)?.name}: ${errorText(error)}`);
    }
    await refresh();
    setSyncing(id, false);
  }
  const news = [
    total.added && `${count(total.added, "video", "videos")} added`,
    total.linked && `${count(total.linked, "post", "posts")} matched`,
  ].filter(Boolean);
  if (news.length) toast.success(`${only ? `${only} synced` : "Synced"}: ${news.join(", ")}`);
  else if (!quiet && !problem) toast.success(`${only ?? "Everything"} is up to date`);
}

/** Runs when the app opens and every few minutes after that. */
export function syncDue() {
  const due = (useApp.getState().ws?.links ?? []).filter((l) => isDue(l, tried.get(l.channelId)));
  if (due.length)
    void syncChannels(
      due.map((l) => l.channelId),
      true,
    );
}
