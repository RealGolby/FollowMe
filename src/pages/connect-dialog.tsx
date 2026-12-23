import { useIndex } from "@/app/store";
import { InstagramDialog } from "@/pages/instagram-dialog";
import { TiktokDialog } from "@/pages/tiktok-dialog";
import { YoutubeDialog } from "@/pages/youtube-dialog";

export function ConnectDialog({ channelId, setup }: { channelId: string; setup?: boolean }) {
  const channel = useIndex().channel.get(channelId)!;
  if (channel.platform === "instagram") return <InstagramDialog channel={channel} />;
  if (channel.platform === "tiktok") return <TiktokDialog channel={channel} setup={setup} />;
  return <YoutubeDialog channel={channel} setup={setup} />;
}
