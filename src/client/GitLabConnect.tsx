import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { machineError } from "./GitHubConnect.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import { openOutside } from "./openOutside.js";
import { SetRow } from "./settings/kit.js";
import type { Identity } from "./storage.js";
import { ConfirmDialog, type Confirmation } from "./ui.js";

/**
 * Connecting this computer to GitLab (gitlab.com or a server of your own), from Settings › Git (Forge drivers, GitLab: merge requests in
 * the same panel as GitHub's pull requests). GitLab has no sign-in by code that works on every server, so the way in is a personal access
 * token with the api scope, made on that GitLab and pasted here once. It goes to the runner on this computer (runner/gitlab-auth.ts),
 * which checks it against that host and keeps it sealed in a file only this user can read. The field is a password field, the token is
 * cleared from the page the moment it is sent, and nothing the runner answers ever holds it.
 */

interface GitlabStatus {
  host: string;
  connected: boolean;
  login?: string;
  avatar?: string;
  source?: "env" | "cli" | "friday";
  managed?: boolean;
  glabInstalled: boolean;
  error?: string;
}

const HOW: Record<NonNullable<GitlabStatus["source"]>, string> = { env: "Signed in from GITLAB_TOKEN", cli: "Signed in with the GitLab CLI", friday: "Signed in from Friday" };

/** The page on the person's GitLab where a token with the api scope is made, with its name and scope already filled in. */
export const tokenPage = (host: string) => `https://${host || "gitlab.com"}/-/user_settings/personal_access_tokens?name=Friday&scopes=api`;

export function GitLabConnect({ identity }: { identity: Identity }) {
  const [hosts, setHosts] = useState<GitlabStatus[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [host, setHost] = useState("gitlab.com");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);

  const read = useCallback(async () => {
    try {
      const r = await hostApi<{ hosts: GitlabStatus[] }>(identity, "/api/runner/gitlab.status");
      setHosts(r.hosts);
      setError("");
    } catch (e) {
      setError(machineError(e));
    }
  }, [identity.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => void read(), [read]);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await hostApi<GitlabStatus>(identity, "/api/runner/gitlab.connect", { method: "POST", body: JSON.stringify({ host: host.trim() || "gitlab.com", token }) });
      setAdding(false);
      setToken("");
      await read();
    } catch (e) {
      setError(machineError(e));
    }
    // Whatever happened, the token is not kept in the page.
    setToken("");
    setBusy(false);
  };
  const disconnect = (h: GitlabStatus) =>
    setConfirm({
      title: `Disconnect ${h.host}?`,
      body: "The token Friday kept comes off this computer. Merge requests there can't be read or opened until you connect again.",
      action: "Disconnect",
      onConfirm: async () => {
        await hostApi<GitlabStatus>(identity, "/api/runner/gitlab.disconnect", { method: "POST", body: JSON.stringify({ host: h.host }) });
        await read();
      },
    });

  const connected = (hosts ?? []).filter((h) => h.connected);
  const broken = (hosts ?? []).filter((h) => !h.connected && h.error);
  const form = adding && (
    <form
      className="msv-fields"
      aria-label="Connect GitLab"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="mdir-field">
        <span>GitLab address</span>
        <input value={host} autoComplete="off" spellCheck={false} placeholder="gitlab.com or gitlab.example.com" onChange={(e) => setHost(e.target.value)} />
        <small>gitlab.com, or the address of your own GitLab.</small>
      </label>
      <label className="mdir-field">
        <span>Personal access token</span>
        <input type="password" autoComplete="off" value={token} placeholder="glpat-…" onChange={(e) => setToken(e.target.value)} />
        <small>
          Made on your GitLab with the api scope.{" "}
          <button type="button" className="link-btn" onClick={() => openOutside(tokenPage(host.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "")))}>
            Make one there
          </button>
          . Kept on this computer in a file only you can read, and never shown again.
        </small>
      </label>
      {error && (
        <p role="alert" className="error small">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || !token.trim()}>
          {busy ? "Connecting…" : "Connect"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => (setAdding(false), setToken(""), setError(""))}>
          Cancel
        </Button>
      </div>
    </form>
  );

  return (
    <>
      {connected.map((h) => (
        <SetRow
          key={h.host}
          setting="gitlab"
          label={`GitLab · @${h.login}`}
          icon={h.avatar ? <img src={h.avatar} alt="" className="size-full rounded-full" /> : <Icon name="user" size={16} />}
          sub={`${h.host} · ${h.source ? HOW[h.source] : "Signed in"}. Merge requests, clones and pushes there use it.`}
        >
          {h.managed ? (
            <Button type="button" variant="outline" size="sm" onClick={() => disconnect(h)}>
              Disconnect
            </Button>
          ) : (
            <span className="text-[13px] text-[var(--text-muted)]">{h.source === "cli" ? "Sign out with glab auth logout" : "Set up outside Friday"}</span>
          )}
        </SetRow>
      ))}
      {broken.map((h) => (
        <SetRow key={h.host} label={`GitLab · ${h.host}`} sub={h.error} />
      ))}
      {!connected.length && !adding && (
        <SetRow setting="gitlab" label="GitLab" sub={hosts === null && !error ? "Looking…" : "Add a personal access token to open and read merge requests, on gitlab.com or your own GitLab."}>
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
            Connect GitLab
          </Button>
        </SetRow>
      )}
      {connected.length > 0 && !adding && (
        <SetRow label="Another GitLab" sub="A second server, or gitlab.com beside your own.">
          <Button type="button" variant="outline" size="sm" onClick={() => (setHost(""), setAdding(true))}>
            Add
          </Button>
        </SetRow>
      )}
      {form && (
        <SetRow stack label="Connect GitLab">
          {form}
        </SetRow>
      )}
      {!adding && error && !hosts && (
        <p role="alert" className="error small">
          {error}
        </p>
      )}
      {confirm && <ConfirmDialog confirmation={confirm} onClose={() => setConfirm(null)} />}
    </>
  );
}
