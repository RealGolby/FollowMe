import clsx from "clsx";
import { Link2, RefreshCw } from "lucide-react";

import { openOverlay, useApp, useIndex, useWorkspace } from "@/app/store";
import { syncChannels } from "@/app/sync";
import { formatMoment } from "@/domain/dates";
import { CONNECTABLE, PLATFORM_LABEL, type Channel } from "@/domain/types";
import { Button, IconButton } from "@/ui/kit";

const lowerDay = (moment: string) => moment.replace(/^(Today|Yesterday)/, (day) => day.toLowerCase());

/** Connect, sign in again or sync: whatever this channel needs next. */
export function SyncStatus({ channel, small }: { channel: Channel; small?: boolean }) {
  const link = useIndex().links.get(channel.id);
  const syncing = useApp((s) => s.syncing.includes(channel.id));
  if (!CONNECTABLE.includes(channel.platform)) return null;
  if (!link || link.signedOut)
    return (
      <Button small={small} onClick={() => openOverlay({ name: "connect", channelId: channel.id })}>
        <Link2 size={16} />
        {link ? "Sign in again" : `Connect ${PLATFORM_LABEL[channel.platform]}`}
      </Button>
    );
  return (
    <span className="flex items-center gap-1 text-[13px] text-soft">
      {syncing ? "Syncing…" : link.syncedAt ? `Synced ${lowerDay(formatMoment(link.syncedAt))}` : "Not synced yet"}
      <IconButton label={`Sync ${channel.name}`} disabled={syncing} onClick={() => void syncChannels([channel.id])}>
        <RefreshCw size={16} className={clsx(syncing && "animate-spin")} />
      </IconButton>
    </span>
  );
}

export function SyncAll() {
  const { links } = useWorkspace();
  const syncing = useApp((s) => s.syncing.length > 0);
  const ready = links.filter((l) => !l.signedOut).map((l) => l.channelId);
  if (!ready.length) return null;
  return (
    <Button disabled={syncing} onClick={() => void syncChannels(ready)}>
      <RefreshCw size={16} className={clsx(syncing && "animate-spin")} />
      {syncing ? "Syncing…" : "Sync channels"}
    </Button>
  );
}
