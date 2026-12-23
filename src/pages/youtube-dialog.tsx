import { invoke } from "@tauri-apps/api/core";
import { FileKey2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { act, closeOverlay, errorText } from "@/app/store";
import type { Channel } from "@/domain/types";
import { BrowserSignIn } from "@/ui/browser-sign-in";
import { WebPage } from "@/ui/confirm-account";
import { Button, Dialog, Field } from "@/ui/kit";

export function YoutubeDialog({ channel, setup }: { channel: Channel; setup?: boolean }) {
  return (
    <BrowserSignIn
      channel={channel}
      setup={setup}
      command="youtube"
      ready="google_ready"
      provider="Google"
      other="Pick another channel"
      renderSetup={(onDone) => <Setup onDone={onDone} />}
    >
      <li>
        <p>
          Sign in with {channel.login ? <b>{channel.login}</b> : "the Google account of this channel"}. If Google shows a
          list of channels, pick this one.
        </p>
      </li>
      <li>
        <p>
          Google warns that it hasn't verified the app. That's normal, because the app is your own. Press{" "}
          <b>Continue</b>, or <b>Advanced</b> and then <b>Go to FollowMe</b>.
        </p>
      </li>
      <li>
        <p>
          Tick both permissions. They only allow reading, so FollowMe can't post, change or delete anything on YouTube.
        </p>
      </li>
    </BrowserSignIn>
  );
}

const CONSOLE = "https://console.cloud.google.com";

const Page = ({ path, children }: { path: string; children: ReactNode }) => (
  <WebPage url={CONSOLE + path}>{children}</WebPage>
);

function showError(error: unknown) {
  toast.error(errorText(error));
  return false;
}

/** Google gives statistics only to registered apps, so the user registers this copy once. */
function Setup({ onDone }: { onDone: () => void }) {
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(work: () => Promise<unknown>) {
    setBusy(true);
    const saved = await work();
    setBusy(false);
    if (saved) onDone();
  }
  return (
    <Dialog
      title="Set up Google access"
      description="Google shows private statistics only to apps it knows, so you register yours. It's free, and you do it once for all your channels on every Google account."
      width={680}
      locked
      onClose={closeOverlay}
    >
      <ol className="steps">
        <li>
          <p>Create a project and name it FollowMe. Keep it selected at the top of every page after that.</p>
          <div className="grid gap-1.5">
            <Page path="/projectcreate">New project</Page>
          </div>
        </li>
        <li>
          <p>Turn on both of these.</p>
          <div className="grid gap-1.5">
            <Page path="/apis/library/youtube.googleapis.com">YouTube Data API v3</Page>
            <Page path="/apis/library/youtubeanalytics.googleapis.com">YouTube Analytics API</Page>
          </div>
        </li>
        <li>
          <p>
            Press <b>Get started</b>. Name the app FollowMe, use your own email, and choose <b>External</b> as the
            audience.
          </p>
          <div className="grid gap-1.5">
            <Page path="/auth/overview">App details</Page>
          </div>
        </li>
        <li>
          <p>
            Press <b>Add users</b> and enter the email of every Google account you want to connect. Google asks you to
            sign in again every seven days until you publish the app, which needs a public home page and privacy policy.
          </p>
          <div className="grid gap-1.5">
            <Page path="/auth/audience">Audience</Page>
          </div>
        </li>
        <li>
          <p>
            Create a client of the type <b>Desktop app</b>. Google shows its secret only this once, so copy it or
            download the file before you close the window.
          </p>
          <div className="grid gap-1.5">
            <Page path="/auth/clients">Clients</Page>
          </div>
        </li>
      </ol>
      <form
        className="mt-6 grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save(() => invoke("google_save_client", { id, secret }).then(() => true, showError));
        }}
      >
        <div className="grid grid-cols-2 gap-4">
          <Field label="Client ID">
            <input
              className="input"
              required
              spellCheck={false}
              autoComplete="off"
              value={id}
              onChange={(e) => setId(e.target.value)}
            />
          </Field>
          <Field label="Client secret">
            <input
              className="input"
              type="password"
              required
              autoComplete="off"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </Field>
        </div>
        <p className="text-[13px] text-faint">
          Both are stored in the Windows Credential Manager on this PC, not in your workspace or its backups.
        </p>
        <div className="flex justify-end gap-2">
          <Button
            className="mr-auto"
            disabled={busy}
            onClick={() => void save(() => act<boolean>("google_import_client").then(Boolean))}
          >
            <FileKey2 size={16} />
            Use the downloaded file
          </Button>
          <Button type="submit" tone="primary" disabled={busy || !id.trim() || !secret.trim()}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
