import type { DiffFile } from "../types.js";
import { commitPaths } from "../commit-paths.js";
import { DEFAULT_BRANCH, readRepo, refreshRepo, type Where } from "./git-flow.js";
import type { Send } from "./useSession.js";
import type { RepoChange } from "./repo-label.js";
export { repoLabel, reposChanged, type RepoChange } from "./repo-label.js";

/**
 * One change across several repositories, committed and shipped as one (Arun, 2026-12-17: "look at adding / improving multi repo
 * support"). A thread that changed web and api had a Commit beside each repo in Changes and nothing for both: two commits written
 * twice, two pull requests that didn't know of each other. Here one message commits every repo the agent changed, and Ship opens a
 * pull request in each, the other repos' first, so the home repo's (the thread's own) can link them all.
 */



export interface AcrossOpts {
  sid: string;
  invite: string;
  lane: string;
  send: Send;
  repos: RepoChange[];
  message: string;
  pr: boolean;
  /** The pull request recorded for a repo once it is opened (SessionState.repoPrs, or .pr for the lane's own). */
  prOf: (repo: string) => string;
  /** Where it has got to, for the button. */
  step?: (what: string) => void;
}

export interface AcrossResult {
  ok: boolean;
  /** What stopped it, naming the repo. */
  error?: string;
  committed: string[];
  prs: { name: string; url: string }[];
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The pull request a repo has once its folder.pr is answered: recorded in the session a moment after. */
async function prRecorded(prOf: (repo: string) => string, repo: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const u = prOf(repo);
    if (u) return u;
    await wait(150);
  }
  return "";
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "changes";

export async function acrossRepos(o: AcrossOpts): Promise<AcrossResult> {
  const out: AcrossResult = { ok: false, committed: [], prs: [] };
  const where = (repo: string): Where => ({ sid: o.sid, invite: o.invite, lane: o.lane, dir: repo });
  const at = (repo: string) => ({ lane: o.lane, ...(repo ? { dir: repo } : {}), quiet: true });
  // The other repos first, the lane's own last: its pull request is the thread's, and lists the others.
  const order = [...o.repos.filter((r) => r.repo), ...o.repos.filter((r) => !r.repo)];
  const subject = o.message.split("\n")[0]!;
  const shipped: RepoChange[] = [];
  for (const r of order) {
    // Only what git still has changed there: the agent's diff is read after each turn, so a file committed since is still in it.
    const st = await readRepo<{ branch?: string; staged?: { path: string }[]; unstaged?: { path: string }[]; untracked?: string[] }>(where(r.repo), "status");
    const now = st ? [...(st.staged ?? []), ...(st.unstaged ?? [])].map((e) => e.path).concat(st.untracked ?? []) : null;
    const files = now ? r.files.filter((f) => now.some((p) => p === f.path || p.endsWith(`/${f.path}`))) : r.files;
    if (!files.length) continue;
    shipped.push(r);
    // A pull request needs a branch of its own: a repo still on main gets one named for the change, as the single commit does.
    if (o.pr) {
      if (st?.branch && DEFAULT_BRANCH.test(st.branch)) {
        const sw = await o.send({ type: "folder.switch", branch: `friday/${slug(subject)}`, create: true, ...at(r.repo) });
        if (!sw.ok) return { ...out, error: `${r.name}: ${sw.error ?? "couldn't move onto a branch of its own."}` };
      }
    }
    o.step?.(`Committing ${r.name}…`);
    const c = await o.send({ type: "folder.commit", message: o.message, only: commitPaths(files, undefined), ...at(r.repo) });
    if (!c.ok) return { ...out, error: `${r.name}: ${c.error ?? "the commit stopped."}` };
    out.committed.push(r.name);
    void refreshRepo(where(r.repo), true);
  }
  if (!shipped.length) return { ...out, error: "Nothing left to commit: it's all committed." };
  if (!o.pr) return { ...out, ok: true };
  const names = shipped.map((r) => r.name);
  const home = shipped.at(-1)!;
  for (const r of shipped) {
    o.step?.(`Opening ${r.name}'s pull request…`);
    const q = r.repo ? `&dir=${encodeURIComponent(r.repo)}` : "";
    const d = (await fetch(`/api/sessions/${encodeURIComponent(o.sid)}/pr-draft?invite=${encodeURIComponent(o.invite)}&lane=${encodeURIComponent(o.lane)}${q}`)
      .then((x) => x.json())
      .catch(() => null)) as { title?: string; body?: string; base?: string } | null;
    const others = out.prs.map((p) => `- ${p.name}: ${p.url}`).join("\n");
    const tie = r !== home
      ? `Part of one change across ${names.join(", ")}. The pull request in ${home.name} links them all; merge them together.`
      : `Goes with:\n${others || names.filter((n) => n !== home.name).map((n) => `- ${n}`).join("\n")}\n\nMerge them together.`;
    const body = `${(d?.body ?? "").trim()}\n\n---\n${tie}`.trim();
    const p = await o.send({ type: "folder.pr", title: d?.title || subject, body, ...(d?.base ? { base: d.base } : {}), ...at(r.repo) });
    if (!p.ok) return { ...out, error: `${r.name}: ${p.error ?? "the pull request couldn't be opened."}` };
    const url = await prRecorded(o.prOf, r.repo);
    if (url) out.prs.push({ name: r.name, url });
  }
  return { ...out, ok: true };
}
