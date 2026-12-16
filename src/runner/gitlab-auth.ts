import { execFile } from "node:child_process";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { childPath } from "./adapters.js";
import { hasVault, isSealed, seal, unseal } from "../local/vault.js";

/**
 * This computer's GitLab logins: finding the ones it has, and keeping a personal access token when it has none.
 *
 * GitLab has no device flow Friday can run for every self-hosted server, so the way in is a personal access token (scope `api`),
 * made on the person's GitLab and pasted into Friday's own field once, per host (gitlab.com or a self-hosted one). It is checked
 * against that host's /user, then kept sealed with the system's store when there is one (local/vault.ts), in a file of Friday's
 * readable by this user alone. A login the person already has is used as it is: GITLAB_TOKEN in the environment, or the `glab`
 * CLI's own. The token is sent to the host it was made for and nowhere else, never to a host a link merely names, and never
 * printed: not in an error, not in the log, not back to the page (its status says who, not what).
 */

const RECORD = () => path.join(homedir(), ".friday", "gitlab.json");

export type GitlabSource = "env" | "cli" | "friday";
export interface Found {
  token: string;
  source: GitlabSource;
}
interface SavedHost {
  login: string;
  /** Sealed when the system has a store to seal with. */
  token: string;
  /** A self-hosted GitLab on plain http inside a company; https otherwise. */
  scheme?: "http";
}
interface Saved {
  hosts: Record<string, SavedHost>;
}

export interface GitlabStatus {
  host: string;
  connected: boolean;
  login?: string;
  avatar?: string;
  source?: GitlabSource;
  /** Friday holds this token itself, so Disconnect can take it out again. */
  managed?: boolean;
  glabInstalled: boolean;
  error?: string;
}

const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?$/;

/** What the person typed for a host (`gitlab.example.com`, `https://gitlab.example.com/`) as host and scheme; null when it isn't one. */
export function cleanHost(raw: string): { host: string; scheme: "http" | "https" } | null {
  const m = /^(?:(https?):\/\/)?([^/\s?#]+)\/?$/i.exec(raw.trim());
  if (!m) return null;
  const host = m[2]!.toLowerCase();
  return HOST_RE.test(host) ? { host, scheme: (m[1]?.toLowerCase() as "http" | "https" | undefined) ?? "https" } : null;
}

/** GITLAB_HOST (glab's own) and FRIDAY_GITLAB_HOSTS (a comma list): the hosts a token in the environment is for, besides gitlab.com. */
function envHosts(): string[] {
  return [process.env.GITLAB_HOST, ...(process.env.FRIDAY_GITLAB_HOSTS ?? "").split(",")]
    .map((h) => cleanHost(h ?? "")?.host ?? "")
    .filter(Boolean);
}
const envToken = () => {
  for (const k of ["GITLAB_TOKEN", "GLAB_TOKEN", "FRIDAY_GITLAB_TOKEN"]) {
    const v = process.env[k]?.trim();
    if (v) return v;
  }
  return "";
};

/** Exported for its test, as github.ts's readSaved is. */
export async function readSaved(): Promise<Saved> {
  try {
    const j = JSON.parse(await readFile(RECORD(), "utf8")) as Saved;
    const hosts: Saved["hosts"] = {};
    let unsealedHere = false;
    for (const [h, v] of Object.entries(j?.hosts ?? {})) {
      if (!v || typeof v.token !== "string" || !v.token || typeof v.login !== "string") continue;
      const plain = unseal(v.token);
      // One that can't be opened (the keyring gone) is as if there were none: GitLab shows as needing connecting again.
      if (plain === null) continue;
      if (!isSealed(v.token) && hasVault()) unsealedHere = true;
      hosts[h] = { login: v.login, token: plain, ...(v.scheme === "http" ? { scheme: "http" as const } : {}) };
    }
    const saved = { hosts };
    // A token kept plain by a run without a vault is sealed as it is first read, as GitHub's is.
    if (unsealedHere) await writeSaved(saved).catch(() => {});
    return saved;
  } catch {
    return { hosts: {} };
  }
}

async function writeSaved(s: Saved): Promise<void> {
  await mkdir(path.dirname(RECORD()), { recursive: true });
  const hosts = Object.fromEntries(Object.entries(s.hosts).map(([h, v]) => [h, { ...v, token: seal(v.token) }]));
  if (!Object.keys(hosts).length) return void (await rm(RECORD(), { force: true }));
  await writeFile(RECORD(), JSON.stringify({ hosts }), { mode: 0o600 });
  await chmod(RECORD(), 0o600).catch(() => {});
}

/** The self-hosted GitLab hosts this computer knows of: connected in Friday, or named in the environment. Never gitlab.com, which needs no telling. */
export async function knownHosts(): Promise<string[]> {
  return [...new Set([...Object.keys((await readSaved()).hosts), ...envHosts()])].filter((h) => h !== "gitlab.com");
}

function exec(cmd: string, args: string[], timeout = 5_000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024, env: { ...process.env, PATH: childPath(), NO_PROMPT: "1" } }, (err, out) => resolve({ ok: !err, out: String(out) })).stdin?.end();
  });
}

let glabPath: Promise<string | null> | null = null;
/** The GitLab CLI, if it's installed. */
export function glabBin(): Promise<string | null> {
  glabPath ??= (async () => {
    if (process.env.FRIDAY_GLAB_BIN) return process.env.FRIDAY_GLAB_BIN;
    const { stat } = await import("node:fs/promises");
    const names = process.platform === "win32" ? ["glab.exe", "glab.cmd", "glab.bat", "glab"] : ["glab"];
    for (const d of childPath().split(path.delimiter)) {
      for (const n of names) {
        const p = path.join(d, n);
        if (await stat(p).then((s) => s.isFile(), () => false)) return p;
      }
    }
    return null;
  })();
  return glabPath;
}

async function find(host: string): Promise<Found | null> {
  const env = envToken();
  if (env && (host === "gitlab.com" || envHosts().includes(host))) return { token: env, source: "env" };
  const saved = (await readSaved()).hosts[host];
  if (saved) return { token: saved.token, source: "friday" };
  const glab = await glabBin();
  if (glab) {
    const r = await exec(glab, ["config", "get", "token", "--host", host]);
    const t = r.ok ? r.out.trim() : "";
    if (t && !/\s/.test(t)) return { token: t, source: "cli" };
  }
  return null;
}

const memo = new Map<string, { at: number; v: Promise<Found | null>; none?: boolean }>();
/** The login this computer has for a GitLab host, looked for at most every few minutes; having none is asked again sooner. */
export function tokenFor(host: string): Promise<Found | null> {
  const hit = memo.get(host);
  if (hit && Date.now() - hit.at < (hit.none ? 15_000 : 5 * 60_000)) return hit.v;
  const v = find(host).catch(() => null);
  const m: NonNullable<ReturnType<typeof memo.get>> = { at: Date.now(), v };
  memo.set(host, m);
  void v.then((f) => (m.none = !f));
  return v;
}
/** Look again next time: the login changed, or the host stopped accepting it. */
export function forgetToken(host?: string): void {
  if (host) memo.delete(host);
  else memo.clear();
}

// FRIDAY_GITLAB_API: a stand-in GitLab for the tests (test/gitlab.test.ts, e2e/local-gitlab-mr.spec.ts), never set in use.
export const apiBase = (host: string, scheme: "http" | "https" = "https"): string => process.env.FRIDAY_GITLAB_API || `${scheme}://${host}/api/v4`;
const headers = (token: string) => ({ "PRIVATE-TOKEN": token, Accept: "application/json", "User-Agent": "friday" });

/** The scheme a host was connected with: http only for a self-hosted one the person typed as http://. */
async function schemeOf(host: string): Promise<"http" | "https"> {
  return (await readSaved()).hosts[host]?.scheme ?? "https";
}

export async function gitlabWho(host: string, token: string, scheme: "http" | "https"): Promise<{ login: string; avatar: string } | { status: number }> {
  const r = await fetch(`${apiBase(host, scheme)}/user`, { headers: headers(token), signal: AbortSignal.timeout(10_000) });
  if (!r.ok) return { status: r.status };
  const j = (await r.json().catch(() => ({}))) as { username?: string; avatar_url?: string };
  return { login: String(j.username ?? ""), avatar: String(j.avatar_url ?? "") };
}

/** One host's status: who is signed in there, or that nobody is. */
export async function gitlabStatus(host = "gitlab.com"): Promise<GitlabStatus> {
  const glabInstalled = !!(await glabBin());
  const found = await tokenFor(host);
  if (!found) return { host, connected: false, glabInstalled };
  const me = await gitlabWho(host, found.token, await schemeOf(host)).catch(() => ({ status: 0 }));
  if ("status" in me) {
    if (me.status === 401) forgetToken(host);
    return { host, connected: false, glabInstalled, source: found.source, error: me.status === 401 ? `${host} no longer accepts the login on this computer. Connect again.` : `${host} didn't answer. Try again in a moment.` };
  }
  return { host, connected: true, login: me.login, avatar: me.avatar, source: found.source, managed: found.source === "friday", glabInstalled };
}

/** Every host there is a login for, or one to connect: gitlab.com first, then the self-hosted ones. */
export async function gitlabHosts(): Promise<GitlabStatus[]> {
  const hosts = ["gitlab.com", ...(await knownHosts())];
  return Promise.all(hosts.map((h) => gitlabStatus(h)));
}

/**
 * Keep a personal access token for a host: checked against the host first (a token it doesn't accept is never kept), then sealed.
 * The error says what was wrong with the host or the token, never the token.
 */
export async function gitlabConnect(hostIn: string, token: string): Promise<GitlabStatus> {
  const h = cleanHost(hostIn || "gitlab.com");
  if (!h) throw new Error("That isn't a GitLab address. Give it like gitlab.com or gitlab.example.com.");
  const t = token.trim();
  if (!t || /\s/.test(t) || t.length < 8 || t.length > 400) throw new Error("Paste the personal access token, with nothing else.");
  const me = await gitlabWho(h.host, t, h.scheme).catch(() => ({ status: 0 }));
  if ("status" in me) throw new Error(me.status === 401 ? `${h.host} didn't accept that token. Check it has the api scope and hasn't expired.` : `${h.host} didn't answer. Check the address and try again.`);
  const saved = await readSaved();
  saved.hosts[h.host] = { login: me.login, token: t, ...(h.scheme === "http" ? { scheme: "http" as const } : {}) };
  await writeSaved(saved);
  forgetToken(h.host);
  return gitlabStatus(h.host);
}

/** Take out the token Friday kept for a host. A login from the environment or glab is the person's own to remove. */
export async function gitlabDisconnect(hostIn: string): Promise<GitlabStatus> {
  const h = cleanHost(hostIn || "gitlab.com");
  if (!h) throw new Error("That isn't a GitLab address.");
  const saved = await readSaved();
  if (!saved.hosts[h.host]) throw new Error(`Friday didn't add the login for ${h.host}. Sign out with glab auth logout, or unset GITLAB_TOKEN.`);
  delete saved.hosts[h.host];
  await writeSaved(saved);
  forgetToken(h.host);
  return gitlabStatus(h.host);
}

/**
 * What lets git push to a GitLab host with the token Friday kept for it, where git has no login of its own: a credential helper that
 * answers from the environment (the token never goes on a command line, where any process could read it). Only hosts Friday holds a
 * token for, so a login from the environment or glab is left to what already pushes with it. Pairs to be added to git's -c list.
 */
export async function gitlabGitEnv(): Promise<{ helpers: { key: string; value: string }[]; vars: Record<string, string> }> {
  const out = { helpers: [] as { key: string; value: string }[], vars: {} as Record<string, string> };
  let i = 0;
  for (const [host, v] of Object.entries((await readSaved()).hosts)) {
    const name = `FRIDAY_GL_TOKEN_${i++}`;
    out.vars[name] = v.token;
    out.helpers.push({ key: `credential.${v.scheme ?? "https"}://${host}.helper`, value: `!f() { test "$1" = get && printf 'username=oauth2\\npassword=%s\\n' "$${name}"; }; f` });
  }
  return out;
}
