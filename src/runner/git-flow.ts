import { execFile } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { authEnv } from "./github.js";
import { forgeRepoOf } from "../forge/repo.js";
import { gitCall, githubSlug, inWorktreeLine, NO_PROMPT, publish, statusOf, toplevel, type Published, type RepoStatus } from "./git.js";

/**
 * The Changes tab's git flow (Arun, 2026-12-05: "1-5", then "ok looks good", on the approved git-c mocks): commit what is staged,
 * one button that knows the next step (publish, push, pull, sync, a pull request), fetch, force push with lease, and a merge that
 * clashed seen through with Abort and Continue. Each answers in JSON, as the Git panel's other moves do (repo-read.ts), and a
 * failure carries git's own words whole, so "Show output" and "Fix it" have them.
 */

/** A git failure with what git printed, both streams, for Show output and for the agent asked to fix it. */
export class GitFlowError extends Error {
  constructor(
    message: string,
    /** All git said, stdout and stderr, cut to the last 8 K. */
    readonly output: string,
    /** What stopped it: "pre-commit hook", "commit-msg hook", "push", "merge". */
    readonly stage: string,
  ) {
    super(message);
  }
}

const tail = (s: string, n = 8000) => (s.length > n ? s.slice(-n) : s).trim();

/** git with both streams kept, never throwing: the code, and everything it said, in order. */
function run(cwd: string, args: string[], env: Record<string, string> = {}, timeout = 120_000): Promise<{ code: number; out: string }> {
  const call = gitCall(["-c", "core.quotePath=false", ...args], { ...NO_PROMPT, ...env });
  return new Promise((resolve) => {
    execFile("git", call.args, { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout, env: call.env }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as unknown as { code: number }).code : -1) : 0;
      resolve({ code, out: `${String(stdout)}${stdout && stderr ? "\n" : ""}${String(stderr)}` });
    });
  });
}

async function must(cwd: string, args: string[], env: Record<string, string> = {}, timeout = 120_000): Promise<string> {
  const r = await run(cwd, args, env, timeout);
  if (r.code !== 0) throw new Error(lastLines(r.out) || `git ${args[0]} failed.`);
  return r.out;
}

/** git's last few lines that say something, without its hints. */
const lastLines = (out: string, n = 3) =>
  out
    .split("\n")
    .map((l) => l.trim().replace(/^(error|fatal):\s*/i, ""))
    .filter((l) => l && !/^hint:/i.test(l))
    .slice(-n)
    .join(" ");

/** What is under way in the folder that git stopped halfway: a merge, a rebase, a cherry-pick or a revert, and what it brings in. */
export interface Midway {
  kind: "merge" | "rebase" | "cherry-pick" | "revert";
  /** The branch or commit coming in: "main", "origin/main", "3f2a1c0". */
  what: string;
}

/** How each clashing file clashes, from git's two status letters. */
export type Clash = "both changed" | "both added" | "both deleted" | "deleted here" | "deleted there" | "added here" | "added there";
const CLASH: Record<string, Clash> = { UU: "both changed", AA: "both added", DD: "both deleted", DU: "deleted here", UD: "deleted there", AU: "added here", UA: "added there" };

/** The Changes tab's status: git's own (statusOf), with each file's size, how each clash clashes, what is midway, and where it pushes. */
export interface FlowStatus extends RepoStatus {
  /** Lines added and taken out, per file: `staged:<path>` and `unstaged:<path>`. */
  counts: Record<string, [number, number]>;
  clash: Record<string, Clash>;
  midway: Midway | null;
  /** The folder has an origin to push to. */
  origin: boolean;
  /** owner/repo, when origin is on GitHub. */
  github: string | null;
  /** The code host when it is not GitHub: where a merge request is opened from here (forge/). */
  forge?: { kind: "gitlab" | "bitbucket"; host: string; project: string } | null;
  /** The branch work merges into here, of main, master, trunk and develop the first the folder has; null with none of them. */
  base: string | null;
  /** Commits on this branch that `base` doesn't have yet: 0 once it is merged, null on `base` itself or without one. */
  unmerged: number | null;
}

export async function flowStatusOf(cwd: string): Promise<FlowStatus> {
  const root = await toplevel(cwd);
  const [base, staged, unstaged, raw, remote, midway, trunks] = await Promise.all([
    statusOf(root),
    run(root, ["diff", "--cached", "--numstat", "--no-renames", "-z"]),
    run(root, ["diff", "--numstat", "--no-renames", "-z"]),
    run(root, ["status", "--porcelain", "-z", "--untracked-files=no"]),
    // The URL as configured, before any url.<base>.insteadOf rewrite: a mirror or a local path stood in for GitHub is still GitHub.
    run(root, ["config", "--get", "remote.origin.url"]),
    midwayOf(root),
    // The branch a finished one merges into here, for "Merge into main" where there is no origin to push to (the 2026-12-09 audit's
    // fix 13).
    run(root, ["for-each-ref", "--format=%(refname:short)", "refs/heads/main", "refs/heads/master", "refs/heads/trunk", "refs/heads/develop"]),
  ]);
  const counts: Record<string, [number, number]> = {};
  const numstat = (out: string, kind: string) => {
    for (const rec of out.split("\0")) {
      const [a, d, p] = rec.split("\t");
      if (p && a !== undefined && d !== undefined) counts[`${kind}:${p.trim()}`] = [Number(a) || 0, Number(d) || 0];
    }
  };
  if (staged.code === 0) numstat(staged.out, "staged");
  if (unstaged.code === 0) numstat(unstaged.out, "unstaged");
  const clash: Record<string, Clash> = {};
  for (const e of raw.code === 0 ? raw.out.split("\0") : []) {
    const k = CLASH[e.slice(0, 2)];
    if (k && e.length > 3) clash[e.slice(3)] = k;
  }
  const url = remote.code === 0 ? remote.out.trim() : "";
  const trunkList = trunks.code === 0 ? trunks.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
  const trunk = ["main", "master", "trunk", "develop"].find((b) => trunkList.includes(b)) ?? null;
  // What Merge into main would bring, so it isn't offered again once merged (the 2026-12-09 audit's fix 13).
  const unmerged = trunk && base.branch && base.branch !== trunk ? Number((await run(root, ["rev-list", "--count", `${trunk}..HEAD`])).out.trim()) || 0 : null;
  return { ...base, counts, clash, midway, origin: !!url, github: url ? githubSlug(url) : null, ...(url ? await otherForge(url) : {}), base: trunk, unmerged };
}

async function otherForge(url: string): Promise<{ forge?: { kind: "gitlab" | "bitbucket"; host: string; project: string } }> {
  const f = await forgeRepoOf(url);
  return f ? { forge: f } : {};
}

/** The folder's own git directory (a worktree's, not the shared one), where git keeps MERGE_HEAD and its rebase. */
async function gitDir(root: string): Promise<string> {
  const d = (await must(root, ["rev-parse", "--git-dir"])).trim();
  return path.resolve(root, d);
}

const exists = (p: string) => access(p, constants.F_OK).then(() => true, () => false);

async function nameOf(root: string, ref: string): Promise<string> {
  const r = await run(root, ["name-rev", "--name-only", "--exclude=refs/tags/*", ref]);
  const n = r.code === 0 ? r.out.trim().replace(/^remotes\//, "").replace(/[~^]\d*$/, "") : "";
  return n && n !== "undefined" ? n : (await run(root, ["rev-parse", "--short", ref])).out.trim();
}

export async function midwayOf(root: string): Promise<Midway | null> {
  const dir = await gitDir(root).catch(() => "");
  if (!dir) return null;
  if (await exists(path.join(dir, "MERGE_HEAD"))) {
    // "Merge branch 'main' of github.com:…", "Merge remote-tracking branch 'origin/main'": the name git wrote, else the commit's.
    const msg = (await readFile(path.join(dir, "MERGE_MSG"), "utf8").catch(() => "")).split("\n")[0] ?? "";
    const m = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(msg);
    return { kind: "merge", what: m?.[1] ?? (await nameOf(root, "MERGE_HEAD")) };
  }
  for (const d of ["rebase-merge", "rebase-apply"]) {
    if (!(await exists(path.join(dir, d)))) continue;
    const onto = (await readFile(path.join(dir, d, "onto"), "utf8").catch(() => "")).trim();
    return { kind: "rebase", what: onto ? await nameOf(root, onto) : "" };
  }
  if (await exists(path.join(dir, "CHERRY_PICK_HEAD"))) return { kind: "cherry-pick", what: (await run(root, ["rev-parse", "--short", "CHERRY_PICK_HEAD"])).out.trim() };
  if (await exists(path.join(dir, "REVERT_HEAD"))) return { kind: "revert", what: (await run(root, ["rev-parse", "--short", "REVERT_HEAD"])).out.trim() };
  return null;
}

/** The hook a failed commit ran into, when one is there to run: pre-commit first, as git runs it. */
async function hookOf(root: string): Promise<string> {
  const custom = (await run(root, ["config", "core.hooksPath"])).out.trim();
  const hooks = custom ? path.resolve(root, custom) : (await run(root, ["rev-parse", "--git-path", "hooks"])).out.trim();
  const dir = path.resolve(root, hooks);
  for (const h of ["pre-commit", "commit-msg", "prepare-commit-msg"]) if (await access(path.join(dir, h), constants.X_OK).then(() => true, () => false)) return `${h} hook`;
  return "";
}

/** A commit that failed, said plainly, with git's and the hook's output kept whole. Exported for commitAll to say the same. */
export async function commitFailure(root: string, out: string): Promise<GitFlowError> {
  if (/tell me who you are|user\.email/i.test(out)) return new GitFlowError("git doesn't know who you are on this machine. Run `git config --global user.name` and `user.email` there once, then commit again.", tail(out), "commit");
  const hook = await hookOf(root);
  return new GitFlowError(lastLines(out) || "git didn't commit.", tail(out), hook || "commit");
}

/**
 * What is staged, committed as it is (Arun, 2026-12-05, "commit what's staged when anything is staged"): no file added or
 * left out, so a hunk staged on its own goes in alone. Midway through a merge it finishes the merge, as `git commit` does.
 */
export async function commitStaged(cwd: string, message: string): Promise<{ sha: string; branch: string; files: number }> {
  const msg = message.trim();
  if (!msg) throw new Error("Write a commit message first.");
  const root = await toplevel(cwd);
  const staged = (await must(root, ["diff", "--cached", "--name-only", "--no-renames", "-z"])).split("\0").filter(Boolean);
  const midway = await midwayOf(root);
  if (!staged.length && midway?.kind !== "merge") throw new Error("Nothing is staged. Stage a file first, or commit the agent's changes.");
  // Five minutes: room for a pre-commit hook that runs the tests, not forever for one that waits on a prompt.
  const r = await run(root, ["commit", "-q", "-m", msg], {}, 300_000);
  if (r.code !== 0) throw await commitFailure(root, r.out);
  const sha = (await must(root, ["rev-parse", "HEAD"])).trim();
  const branch = (await must(root, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  return { sha, branch, files: staged.length };
}

/** A push that failed, said as publish says it, with git's own words kept for Show output. */
function pushFailure(e: Error, out = ""): GitFlowError {
  return e instanceof GitFlowError ? e : new GitFlowError(e.message, tail(out || e.message), "push");
}

/** The branch pushed, or published (its first push sets its upstream); with `force`, over what the remote has, only if that is what this folder last saw. */
export async function pushOf(cwd: string, force = false): Promise<Published> {
  const root = await toplevel(cwd);
  if (!force) return publish(root, { pr: false, title: "" }).catch((e: Error) => Promise.reject(pushFailure(e)));
  const branch = (await must(root, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  if (branch === "HEAD") throw new Error("The folder isn't on a branch, so there's nothing to push.");
  if (/^(main|master|trunk|develop)$/.test(branch)) throw new Error(`Friday won't force push ${branch}. Push a branch of its own instead.`);
  const r = await run(root, ["push", "-u", "--force-with-lease", "origin", "HEAD"], await authEnv(), 180_000);
  if (r.code !== 0) {
    const why = /stale info|rejected/i.test(r.out) ? `The remote ${branch} moved since this folder last fetched it, so it wasn't overwritten. Fetch, look, then try again.` : lastLines(r.out);
    throw new GitFlowError(why, tail(r.out), "push");
  }
  return { branch, pushed: true };
}

/** What origin has now, without changing a file here: the branch's behind count is right afterwards. */
export async function fetchOf(cwd: string): Promise<{ fetched: true }> {
  const root = await toplevel(cwd);
  const r = await run(root, ["fetch", "--prune", "origin"], await authEnv(), 120_000);
  if (r.code !== 0) throw new GitFlowError(/could not read|Authentication|terminal prompts/i.test(r.out) ? "git couldn't sign in to the remote from this machine. Fetch once from a terminal there so it remembers the login." : lastLines(r.out), tail(r.out), "fetch");
  return { fetched: true };
}

/** The branch work merges into here: of main, master, trunk and develop, the first the folder has. */
export async function trunkOf(root: string): Promise<string | null> {
  const r = await run(root, ["for-each-ref", "--format=%(refname:short)", "refs/heads/main", "refs/heads/master", "refs/heads/trunk", "refs/heads/develop"]);
  const has = r.code === 0 ? r.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
  return ["main", "master", "trunk", "develop"].find((b) => has.includes(b)) ?? null;
}

/** The folder that has this branch checked out, when one does (git worktree list). */
async function holderOf(root: string, branch: string): Promise<string | null> {
  const r = await run(root, ["worktree", "list", "--porcelain"]);
  if (r.code !== 0) return null;
  let at = "";
  for (const line of r.out.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) at = line.slice(9);
    else if (line === `branch refs/heads/${branch}` && at) return at;
  }
  return null;
}

/**
 * Merge into main, for a repository with no remote to push to (Arun, 2026-12-09: "I need this product to be so easy to use and
 * navigate"; the audit's fix 13: the only ending offered was a push that couldn't happen). The folder stays on its branch: main moves
 * forward to it when main hasn't moved, else the merge is made in a short-lived worktree of main, so nothing checked out changes
 * under the agents. A clash stops it with main as it was, the clashing files named.
 */
export async function mergeOf(cwd: string): Promise<{ merged: true; into: string; branch: string; output: string } | { error: string; clashed?: string[] }> {
  const root = await toplevel(cwd);
  const st = await statusOf(root);
  if (st.staged.length || st.unstaged.length || st.conflicted.length) return { error: "Commit the changes first, then merge." };
  const branch = (await must(root, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  const into = await trunkOf(root);
  if (!into) return { error: "There's no main or master branch here to merge into." };
  if (!branch || branch === "HEAD" || branch === into) return { error: `This folder is on ${into} already.` };
  const ahead = Number((await must(root, ["rev-list", "--count", `${into}..${branch}`])).trim()) || 0;
  if (!ahead) return { error: `${into} has everything on ${branch} already.` };
  // main is checked out in a folder of its own (the usual shape: the project on main, the agent in its own copy on a branch): git
  // moves no branch another folder holds, so the merge is made there, where main is. Every press failed on "cannot force update the
  // branch 'main' used by worktree at …" (the 2026-12-10 sweep). That folder must have nothing uncommitted for it to change under.
  const held = await holderOf(root, into);
  if (held) {
    const dirty = (await run(held, ["status", "--porcelain", "--untracked-files=no"])).out.trim();
    if (dirty) return { error: `${into} is open in ${held} with uncommitted changes. Commit or stash them there, then merge.` };
    const who = (await run(held, ["config", "user.email"])).out.trim() ? [] : ["-c", "user.name=Friday", "-c", "user.email=friday@localhost"];
    const forward = (await run(root, ["merge-base", "--is-ancestor", into, branch])).code === 0;
    const m = await run(held, forward ? ["merge", "--ff-only", branch] : [...who, "merge", "--no-ff", "--no-edit", "-m", `Merge ${branch} into ${into}`, branch], {}, 300_000);
    if (m.code !== 0) {
      const clashed = (await run(held, ["diff", "--name-only", "--diff-filter=U"])).out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (!forward) await run(held, ["merge", "--abort"]);
      if (!clashed.length) return { error: lastLines(m.out) || `Couldn't merge into ${into}.` };
      return { error: `${branch} and ${into} both changed the same lines in ${clashed.slice(0, 3).join(", ")}: sync ${into} into this branch and settle it here first.`, clashed };
    }
    return { merged: true, into, branch, output: forward ? `${into} moved forward to ${branch} (${ahead} commit${ahead === 1 ? "" : "s"}).` : `Merged ${branch} into ${into}.` };
  }
  // main hasn't moved since the branch left it: main simply moves forward to it.
  if ((await run(root, ["merge-base", "--is-ancestor", into, branch])).code === 0) {
    const ff = await run(root, ["branch", "-f", into, branch]);
    if (ff.code !== 0) return { error: lastLines(ff.out) || `Couldn't move ${into}.` };
    return { merged: true, into, branch, output: `${into} moved forward to ${branch} (${ahead} commit${ahead === 1 ? "" : "s"}).` };
  }
  // main moved on too: a merge commit, made in a worktree of main of its own.
  const tmp = path.join(path.dirname(root), `.friday-merge-${path.basename(root)}-${Date.now().toString(36)}`);
  const add = await inWorktreeLine(root, () => run(root, ["worktree", "add", "--quiet", tmp, into]));
  if (add.code !== 0) return { error: lastLines(add.out) || `Couldn't open ${into} to merge into.` };
  try {
    const who = (await run(root, ["config", "user.email"])).out.trim() ? [] : ["-c", "user.name=Friday", "-c", "user.email=friday@localhost"];
    const m = await run(tmp, [...who, "merge", "--no-ff", "--no-edit", "-m", `Merge ${branch} into ${into}`, branch], {}, 300_000);
    if (m.code !== 0) {
      const clashed = (await run(tmp, ["diff", "--name-only", "--diff-filter=U"])).out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      await run(tmp, ["merge", "--abort"]);
      return { error: `${branch} and ${into} both changed the same lines${clashed.length ? ` in ${clashed.slice(0, 3).join(", ")}` : ""}: sync ${into} into this branch and settle it here first.`, ...(clashed.length ? { clashed } : {}) };
    }
  } finally {
    await inWorktreeLine(root, () => run(root, ["worktree", "remove", "--force", tmp]));
  }
  return { merged: true, into, branch, output: `Merged ${branch} into ${into}.` };
}

/**
 * Ahead and behind at once: the upstream's commits merged in, then this branch pushed. A merge that clashes stops there, with
 * the files left for the conflicts bar (Resolve, Abort, Continue); nothing is pushed until it is finished.
 */
export async function syncOf(cwd: string): Promise<{ synced: boolean; clashed?: string[]; output?: string }> {
  const root = await toplevel(cwd);
  await fetchOf(root);
  const up = await run(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  if (up.code !== 0) {
    await pushOf(root);
    return { synced: true };
  }
  const behind = Number((await must(root, ["rev-list", "--count", "HEAD..@{u}"])).trim()) || 0;
  if (behind) {
    const m = await run(root, ["merge", "--no-edit", "@{u}"], {}, 300_000);
    if (m.code !== 0) {
      const st = await statusOf(root);
      if (st.conflicted.length) return { synced: false, clashed: st.conflicted, output: tail(m.out) };
      throw new GitFlowError(lastLines(m.out) || "The merge didn't go through.", tail(m.out), "merge");
    }
  }
  const ahead = Number((await must(root, ["rev-list", "--count", "@{u}..HEAD"])).trim()) || 0;
  if (ahead) await pushOf(root);
  return { synced: true };
}

/** What git stopped halfway put back as it was before it started. */
export async function abortOf(cwd: string): Promise<{ aborted: Midway["kind"] }> {
  const root = await toplevel(cwd);
  const m = await midwayOf(root);
  if (!m) throw new Error("Nothing is halfway here to stop.");
  await must(root, [m.kind, "--abort"]);
  return { aborted: m.kind };
}

/** What git stopped halfway finished, once nothing clashes: the merge committed, the rebase or cherry-pick carried on. */
export async function continueOf(cwd: string): Promise<{ continued: Midway["kind"]; midway: Midway | null }> {
  const root = await toplevel(cwd);
  const m = await midwayOf(root);
  if (!m) throw new Error("Nothing is halfway here to finish.");
  const left = (await statusOf(root)).conflicted;
  if (left.length) throw new Error(`${left.length === 1 ? `${left[0]} still clashes` : `${left.length} files still clash`}. Mark ${left.length === 1 ? "it" : "each"} resolved first.`);
  // No editor opens: git's own message for the merge or the commit being carried on is kept.
  const editor = { GIT_EDITOR: "true", GIT_SEQUENCE_EDITOR: "true" };
  const r = m.kind === "merge" ? await run(root, ["commit", "--no-edit", "-q"], editor, 300_000) : await run(root, [m.kind, "--continue"], editor, 300_000);
  if (r.code !== 0) {
    if (m.kind === "merge") throw await commitFailure(root, r.out);
    throw new GitFlowError(lastLines(r.out) || `The ${m.kind} didn't carry on.`, tail(r.out), m.kind);
  }
  return { continued: m.kind, midway: await midwayOf(root) };
}
