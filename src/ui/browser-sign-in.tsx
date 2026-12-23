import { Channel as Pipe, invoke } from "@tauri-apps/api/core";
import { Copy, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { act, closeOverlay, copyText, errorText } from "@/app/store";
import { syncChannels } from "@/app/sync";
import type { Channel } from "@/domain/types";
import { ConfirmAccount, type Account } from "@/ui/confirm-account";
import { Button, Dialog } from "@/ui/kit";

type Step =
  { name: "setup" } | { name: "start" } | { name: "waiting"; link?: string } | { name: "confirm"; account: Account };

/** Connects a channel by signing in on the platform's own page, in the user's browser. */
export function BrowserSignIn({
  channel,
  setup,
  command,
  ready,
  provider,
  other,
  renderSetup,
  children,
}: {
  channel: Channel;
  setup?: boolean;
  /** The commands start with this name. */
  command: "youtube" | "tiktok";
  /** Asks whether the app is registered at the provider. */
  ready: string;
  provider: string;
  other: string;
  renderSetup: (onDone: () => void) => ReactNode;
  /** What to do on the provider's page. */
  children: ReactNode;
}) {
  const channelId = channel.id;
  const [step, setStep] = useState<Step | null>(setup ? { name: "setup" } : null);
  const [error, setError] = useState("");
  /** Goes up with every new attempt, so the answer to a cancelled one is ignored. */
  const attempt = useRef(0);

  useEffect(() => {
    if (setup) return;
    let open = true;
    void act<boolean>(ready).then((done) => open && setStep(done ? { name: "start" } : { name: "setup" }));
    return () => {
      open = false;
    };
  }, [setup, ready]);
  // Closing the dialog in any way also ends a sign-in that is still waiting.
  useEffect(() => {
    const attempts = attempt;
    return () => {
      attempts.current++;
      void invoke(`${command}_cancel`).catch(() => undefined);
    };
  }, [command]);

  async function signIn() {
    const mine = ++attempt.current;
    setError("");
    setStep({ name: "waiting" });
    const link = new Pipe<string>();
    link.onmessage = (url) => {
      if (mine === attempt.current) setStep({ name: "waiting", link: url });
    };
    try {
      const { accounts, again } = await invoke<{ accounts: Account[]; again: boolean }>(`${command}_sign_in`, {
        channelId,
        link,
      });
      if (mine !== attempt.current) return;
      if (again) {
        closeOverlay();
        void syncChannels([channelId]);
      } else setStep({ name: "confirm", account: accounts[0]! });
    } catch (problem) {
      if (mine !== attempt.current) return;
      setError(errorText(problem));
      setStep({ name: "start" });
    }
  }

  function cancel() {
    attempt.current++;
    void act(`${command}_cancel`);
    setStep({ name: "start" });
  }

  if (!step) return null;
  if (step.name === "setup")
    return renderSetup(() => {
      setError("");
      setStep({ name: "start" });
    });
  return (
    <Dialog title={`Connect ${channel.name}`} width={500} locked onClose={closeOverlay}>
      {step.name === "start" && (
        <>
          {error && (
            <p className="selectable mb-4 text-late" role="alert">
              {error}
            </p>
          )}
          <ol className="steps">{children}</ol>
          <div className="mt-6 flex items-center justify-end gap-2">
            <Button
              tone="quiet"
              className="mr-auto !px-0 hover:!bg-transparent"
              onClick={() => setStep({ name: "setup" })}
            >
              Change {provider} access
            </Button>
            <Button tone="primary" onClick={() => void signIn()}>
              Sign in with {provider}
            </Button>
          </div>
        </>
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
        <ConfirmAccount
          channel={channel}
          accounts={[step.account]}
          command={`${command}_connect`}
          other={other}
          onOther={() => void signIn()}
        />
      )}
    </Dialog>
  );
}
