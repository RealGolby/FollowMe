import { Channel as Pipe, invoke } from "@tauri-apps/api/core";
import { Copy, ExternalLink, FileKey2, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { act, closeOverlay, copyText, errorText, useIndex, useWorkspace, write } from "@/app/store";
import { syncYoutube } from "@/app/youtube";
import { formatNumber } from "@/domain/numbers";
import type { Channel } from "@/domain/types";
import { suggestProject } from "@/domain/youtube";
import { Button, Dialog, Field, PlatformGlyph } from "@/ui/kit";

interface Account {
  youtubeId: string;
  title: string;
  handle: string;
  subscribers: number | null;
  videos: number;
}

type Step =
  { name: "setup" } | { name: "start" } | { name: "waiting"; link?: string } | { name: "confirm"; account: Account };

export function YoutubeDialog({ channelId, setup }: { channelId: string; setup?: boolean }) {
  const channel = useIndex().channel.get(channelId)!;
  const [step, setStep] = useState<Step | null>(setup ? { name: "setup" } : null);
  const [error, setError] = useState("");
  /** Goes up with every new attempt, so the answer to a cancelled one is ignored. */
  const attempt = useRef(0);

  useEffect(() => {
    if (setup) return;
    let open = true;
    void act<boolean>("google_ready").then((ready) => open && setStep(ready ? { name: "start" } : { name: "setup" }));
    return () => {
      open = false;
    };
  }, [setup]);
  // Closing the dialog in any way also ends a sign-in that is still waiting.
  useEffect(() => {
    const attempts = attempt;
    return () => {
      attempts.current++;
      void invoke("youtube_cancel").catch(() => undefined);
    };
  }, []);

  async function signIn() {
    const mine = ++attempt.current;
    setError("");
    setStep({ name: "waiting" });
    const link = new Pipe<string>();
    link.onmessage = (url) => {
      if (mine === attempt.current) setStep({ name: "waiting", link: url });
    };
    try {
      const { account, again } = await invoke<{ account: Account; again: boolean }>("youtube_sign_in", {
        channelId,
        link,
      });
      if (mine !== attempt.current) return;
      if (again) {
        closeOverlay();
        void syncYoutube([channelId]);
      } else setStep({ name: "confirm", account });
    } catch (problem) {
      if (mine !== attempt.current) return;
      setError(errorText(problem));
      setStep({ name: "start" });
    }
  }

  function cancel() {
    attempt.current++;
    void act("youtube_cancel");
    setStep({ name: "start" });
  }

  if (!step) return null;
  if (step.name === "setup")
    return (
      <Setup
        onDone={() => {
          setError("");
          setStep({ name: "start" });
        }}
      />
    );
  return (
    <Dialog title={`Connect ${channel.name}`} width={500} locked onClose={closeOverlay}>
      {step.name === "start" && (
        <Start
          channel={channel}
          error={error}
          onSignIn={() => void signIn()}
          onSetup={() => setStep({ name: "setup" })}
        />
      )}
      {step.name === "waiting" && (
        <>
          <p className="flex items-center gap-3 text-base" role="status">
            <LoaderCircle size={20} className="flex-none animate-spin text-soft" />
            Finish signing in in your browser
          </p>
          <p className="mt-3 text-soft">
            Are you signed in to this account in another browser? Copy the link and open it there.
          </p>
          <div className="mt-6 flex justify-end gap-2">
            <Button className="mr-auto" disabled={!step.link} onClick={() => void copyText(step.link!, "Link")}>
              <Copy size={16} />
              Copy link
            </Button>
            <Button onClick={cancel}>Cancel</Button>
          </div>
        </>
      )}
      {step.name === "confirm" && (
        <ConfirmChannel channel={channel} account={step.account} onOther={() => void signIn()} />
      )}
    </Dialog>
  );
}

function Start({
  channel,
  error,
  onSignIn,
  onSetup,
}: {
  channel: Channel;
  error: string;
  onSignIn: () => void;
  onSetup: () => void;
}) {
  return (
    <>
      {error && (
        <p className="selectable mb-4 text-late" role="alert">
          {error}
        </p>
      )}
      <ol className="steps">
        <li>
          <p>
            {channel.login ? (
              <>
                Sign in with <b>{channel.login}</b>. If Google shows a list of channels, pick this one.
              </>
            ) : (
              "Sign in with the Google account of this channel. If Google shows a list of channels, pick this one."
            )}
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
            Tick both permissions. They only allow reading, so FollowMe can't post, change or delete anything on
            YouTube.
          </p>
        </li>
      </ol>
      <div className="mt-6 flex items-center justify-end gap-2">
        <Button tone="quiet" className="mr-auto !px-0 hover:!bg-transparent" onClick={onSetup}>
          Change Google access
        </Button>
        <Button tone="primary" onClick={onSignIn}>
          Sign in with Google
        </Button>
      </div>
    </>
  );
}

function ConfirmChannel({ channel, account, onOther }: { channel: Channel; account: Account; onOther: () => void }) {
  const ws = useWorkspace();
  const [project, setProject] = useState(() => suggestProject(channel, ws) ?? "");
  const [busy, setBusy] = useState(false);
  async function connect() {
    setBusy(true);
    if (await write("youtube_connect", { channelId: channel.id, projectId: project || null })) {
      closeOverlay();
      void syncYoutube([channel.id]);
    } else setBusy(false);
  }
  return (
    <>
      <div className="surface flex items-center gap-4 p-4">
        <PlatformGlyph platform="youtube" size={44} />
        <div className="min-w-0">
          <b className="block truncate text-lg">{account.title}</b>
          <span className="text-soft">
            {[
              account.handle,
              account.subscribers !== null && `${formatNumber(account.subscribers)} subscribers`,
              `${formatNumber(account.videos)} public videos`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
      </div>
      <p className="my-5 text-soft">
        Its public and scheduled videos are added to FollowMe. Posts you already have here are matched, not doubled.
      </p>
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
          Pick another channel
        </Button>
        <Button tone="primary" disabled={busy} onClick={() => void connect()}>
          Connect and import
        </Button>
      </div>
    </>
  );
}

const CONSOLE = "https://console.cloud.google.com";

function Page({ path, children }: { path: string; children: ReactNode }) {
  return (
    <Button small className="!justify-start" onClick={() => void act("open_url", { url: CONSOLE + path })}>
      <ExternalLink size={14} />
      {children}
    </Button>
  );
}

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
