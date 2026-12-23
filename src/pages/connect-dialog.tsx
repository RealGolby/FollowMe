import { useIndex } from "@/app/store";
import { InstagramDialog } from "@/pages/instagram-dialog";
import { YoutubeDialog } from "@/pages/youtube-dialog";

export function ConnectDialog({ channelId, setup }: { channelId: string; setup?: boolean }) {
  const channel = useIndex().channel.get(channelId)!;
  if (channel.platform === "instagram") return <InstagramDialog channel={channel} />;
  return <YoutubeDialog channel={channel} setup={setup} />;
}
