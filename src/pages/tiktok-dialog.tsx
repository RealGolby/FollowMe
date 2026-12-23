import { invoke } from "@tauri-apps/api/core";
import { Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { closeOverlay, copyText, errorText } from "@/app/store";
import type { Channel } from "@/domain/types";
import { BrowserSignIn } from "@/ui/browser-sign-in";
import { WebPage } from "@/ui/confirm-account";
import { Button, Dialog, Field } from "@/ui/kit";

/** Where TikTok sends the browser after the sign-in. The port is different every time. */
const REDIRECT = "http://127.0.0.1:*/callback/";

export function TiktokDialog({ channel, setup }: { channel: Channel; setup?: boolean }) {
  return (
    <BrowserSignIn
      channel={channel}
      setup={setup}
      command="tiktok"
      ready="tiktok_ready"
      provider="TikTok"
      other="Use another account"
      renderSetup={(onDone) => <Setup onDone={onDone} />}
    >
      <li>
        <p>
          Sign in with <b>{channel.login || "the account of this channel"}</b>. It has to be one of the target users of
          your sandbox.
        </p>
      </li>
      <li>
        <p>
          Leave every permission turned on. They only allow reading, so FollowMe can't post, change or delete anything on
          TikTok.
        </p>
      </li>
      <li>
        <p>
          Does TikTok show an error about <b>client_key</b>? Then the key is from <b>Production</b>. Press{" "}
          <b>Change TikTok access</b> and copy the key and the secret from the sandbox.
        </p>
      </li>
    </BrowserSignIn>
  );
}

/** TikTok gives numbers only to registered apps. A sandbox is enough for your own accounts and needs no review. */
function Setup({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await invoke("tiktok_save_client", { key, secret });
      onDone();
    } catch (problem) {
      toast.error(errorText(problem));
      setBusy(false);
    }
  }
  return (
    <Dialog
      title="Set up TikTok access"
      description="TikTok shows numbers only to apps it knows, so you register yours. It's free, you do it once for all your accounts, and a sandbox needs no review."
      width={680}
      locked
      onClose={closeOverlay}
    >
      <ol className="steps">
        <li>
          <p>
            Create an app named FollowMe. Then switch it from <b>Production</b> to <b>Sandbox</b> at the top and create a
            sandbox.
          </p>
          <div className="grid gap-1.5">
            <WebPage url="https://developers.tiktok.com/apps/">Your apps</WebPage>
          </div>
        </li>
        <li>
          <p>
            Fill in the app details and pick <b>Desktop</b> as the platform. Add <b>Login Kit</b> and paste this address
            as its Desktop redirect: <span className="selectable font-semibold">{REDIRECT}</span>
          </p>
          <div className="grid gap-1.5">
            <Button small className="!justify-start" onClick={() => void copyText(REDIRECT, "Address")}>
              <Copy size={14} />
              Copy address
            </Button>
          </div>
        </li>
        <li>
          <p>
            Add the scopes <b>user.info.profile</b>, <b>user.info.stats</b> and <b>video.list</b>, then press{" "}
            <b>Apply changes</b>.
          </p>
        </li>
        <li>
          <p>
            Under <b>Target users</b>, press <b>Add account</b> and sign in to every TikTok account you want to connect.
          </p>
        </li>
        <li>
          <p>
            Copy the client key and the client secret from <b>Credentials</b>, still in the sandbox.
          </p>
        </li>
      </ol>
      <form
        className="mt-6 grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="grid grid-cols-2 gap-4">
          {(
            [
              ["Client key", key, setKey, "text"],
              ["Client secret", secret, setSecret, "password"],
            ] as const
          ).map(([label, value, set, type]) => (
            <Field key={label} label={label}>
              <input
                className="input"
                type={type}
                required
                spellCheck={false}
                autoComplete="off"
                value={value}
                onChange={(e) => set(e.target.value)}
              />
            </Field>
          ))}
        </div>
        <p className="text-[13px] text-faint">
          Both are stored in the Windows Credential Manager on this PC, not in your workspace or its backups.
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={closeOverlay}>Cancel</Button>
          <Button type="submit" tone="primary" disabled={busy || !key.trim() || !secret.trim()}>
            {busy ? "Checking…" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
