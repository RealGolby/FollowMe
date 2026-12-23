import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import { closeOverlay, errorText, useIndex } from "@/app/store";
import { syncChannels } from "@/app/sync";
import type { Channel } from "@/domain/types";
import { ConfirmAccount, WebPage, type Account } from "@/ui/confirm-account";
import { Button, Dialog, Field } from "@/ui/kit";

/** Meta answers "Page Not Found" there without a sign-in, so these go through its sign-in page. */
const developers = (path: string) =>
  "https://business.facebook.com/business/loginpage/?next=" +
  encodeURIComponent(`https://developers.facebook.com${path}`);

/** Meta gives a token for your own account without a review, so one is pasted here instead of signing in. */
export function InstagramDialog({ channel }: { channel: Channel }) {
  const link = useIndex().links.get(channel.id);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(
    () => () => {
      void invoke("instagram_cancel").catch(() => undefined);
    },
    [],
  );

  async function check() {
    setBusy(true);
    setError("");
    try {
      const found = await invoke<{ accounts: Account[]; again: boolean }>("instagram_sign_in", {
        channelId: channel.id,
        token,
      });
      setToken("");
      if (found.again) {
        closeOverlay();
        void syncChannels([channel.id]);
      } else setAccounts(found.accounts);
    } catch (problem) {
      setError(errorText(problem));
    }
    setBusy(false);
  }

  if (accounts)
    return (
      <Dialog title={`Connect ${channel.name}`} width={500} locked onClose={closeOverlay}>
        <ConfirmAccount
          channel={channel}
          accounts={accounts}
          command="instagram_connect"
          other="Use another token"
          onOther={() => setAccounts(null)}
        />
      </Dialog>
    );
  return (
    <Dialog
      title={link ? "Use a new token" : `Connect ${channel.name}`}
      description={
        link
          ? `Generate a new token for ${link.title} as in steps 3 and 5, then paste it here.`
          : "Meta shows statistics only to apps it knows, so you register your own. It's free and needs no review, because it only reads your own account."
      }
      width={680}
      locked
      onClose={closeOverlay}
    >
      <ol className="steps">
        <li>
          <p>
            In the Instagram app, open <b>Settings</b>, then <b>Account type and tools</b>, and switch to a{" "}
            <b>professional account</b>. Creator is fine. Skip this if you already have one.
          </p>
        </li>
        <li>
          <p>
            Sign in with Facebook and register as a developer if Meta asks. Then create an app named FollowMe with the
            use case <b>Manage messaging & content on Instagram</b>, and connect it to a business portfolio. You don't
            need to verify a business. If Meta's text message never arrives, it also accepts a card added in Meta Pay.
          </p>
          <div className="grid gap-1.5">
            <WebPage url={developers("/apps/creation/")}>New app</WebPage>
          </div>
        </li>
        <li>
          <p>
            In the app, open <b>Use cases</b>, <b>Customize</b>, then <b>API setup with Unified login</b>. Create a
            configuration, press <b>Edit permissions</b> and add <b>instagram_manage_insights</b>. You can take out ads,
            comments and publishing.
          </p>
          <div className="grid gap-1.5">
            <WebPage url={developers("/apps/")}>Your apps</WebPage>
          </div>
        </li>
        <li>
          <p>
            Under <b>Generate access tokens</b>, press <b>Add account</b> and enter your Instagram name. Then accept the
            invitation on Instagram, under <b>Apps and websites</b>, <b>Tester invites</b>.
          </p>
          <div className="grid gap-1.5">
            <WebPage url="https://www.instagram.com/accounts/manage_access/">Tester invites</WebPage>
          </div>
        </li>
        <li>
          <p>
            Back in the app, press <b>Generate token</b>, sign in and pick your account. Meta shows the token only this
            once, so copy it before you close the window.
          </p>
        </li>
      </ol>
      <form
        className="mt-6 grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void check();
        }}
      >
        <Field label="Access token">
          <input
            className="input"
            type="password"
            required
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </Field>
        {error && (
          <p className="selectable text-late" role="alert">
            {error}
          </p>
        )}
        <p className="text-[13px] text-faint">
          FollowMe only reads your profile, posts and statistics. Meta includes messages in every token, but FollowMe
          never opens them. The token is stored in the Windows Credential Manager on this PC, not in your workspace or
          its backups.
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={closeOverlay}>Cancel</Button>
          <Button type="submit" tone="primary" disabled={busy || !token.trim()}>
            {busy ? "Checking…" : "Continue"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
