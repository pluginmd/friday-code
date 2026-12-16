import { execFile } from "node:child_process";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { authEnv } from "./github.js";
import { defaultBranch, gh, inWorktreeLine, NO_PROMPT, publish } from "./git.js";

/**
 * The computer's side of Ship (ship.ts, ship-run.ts) past the pull request: what GitHub's deployments say for a commit (Vercel,
 * Netlify, Render and the rest report there, so no sign-in of their own is needed), Undo as a revert of what was shipped, and a
 * release as a tag with GitHub's own notes. Each works in a copy of its own off the remote's default branch, so the person's folder
 * is never touched. Plain data back; ship-run.ts decides.
 */

const SHA = /^[0-9a-f]{7,40}$/i;
const TAG = /^v?\d+\.\d+\.\d+([-.][\w.]+)?$/;

function run(cwd: string, cmd: string, args: string[], env: Record<string, string> = {}, timeout = 120_000): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { cwd, timeout, maxBuffer: 8 << 20, windowsHide: true, env: { ...process.env, ...env } }, (err, out, errOut) =>
      err ? reject(Object.assign(new Error(String(errOut || err.message).trim().split("\n").slice(-3).join(" ")), { stdout: String(out) })) : resolve(String(out)),
    ),
  );
}
const git = async (cwd: string, args: string[], timeout?: number) => run(cwd, "git", args, { ...NO_PROMPT, ...(await authEnv()) }, timeout);

async function topOf(cwd: string): Promise<string> {
  const top = (await git(cwd, ["rev-parse", "--show-toplevel"]).catch(() => "")).trim();
  if (!top) throw new Error("This folder isn't a git repository.");
  return top;
}

/** A copy of the remote's default branch, fresh, in a temp folder; removed by `done`. */
async function copyOfDefault(top: string): Promise<{ dir: string; def: string; done: () => Promise<void> }> {
  const def = await defaultBranch(top);
  await git(top, ["fetch", "-q", "origin", def], 120_000);
  const dir = await mkdtemp(path.join(tmpdir(), "friday-ship-"));
  await inWorktreeLine(top, () => git(top, ["worktree", "add", "-q", "--detach", dir, `origin/${def}`], 120_000));
  return { dir, def, done: async () => {
    await inWorktreeLine(top, () => git(top, ["worktree", "remove", "--force", dir])).catch(() => rm(dir, { recursive: true, force: true }));
  } };
}

export type Deploy = { env: string; state: "pending" | "success" | "failure"; url?: string };

/** GitHub's deployments for one commit, the newest per environment, with their latest status. */
export async function deploysOf(repo: string, sha: string): Promise<Deploy[]> {
  if (!SHA.test(sha)) throw new Error("Which commit?");
  const list = JSON.parse((await gh(tmpdir(), ["api", `repos/${repo}/deployments?sha=${sha}&per_page=20`]).catch(() => "[]")) || "[]") as { id: number; environment?: string; created_at?: string }[];
  const newest = new Map<string, { id: number; environment?: string; created_at?: string }>();
  for (const d of Array.isArray(list) ? list : []) {
    const env = String(d.environment ?? "").slice(0, 60) || "deploy";
    const had = newest.get(env);
    if (!had || String(d.created_at ?? "") > String(had.created_at ?? "")) newest.set(env, d);
  }
  const out: Deploy[] = [];
  for (const [env, d] of [...newest].slice(0, 6)) {
    const st = JSON.parse((await gh(tmpdir(), ["api", `repos/${repo}/deployments/${d.id}/statuses?per_page=1`]).catch(() => "[]")) || "[]") as { state?: string; environment_url?: string; target_url?: string }[];
    const s = String(st[0]?.state ?? "pending");
    const url = String(st[0]?.environment_url || st[0]?.target_url || "");
    out.push({ env, state: s === "success" ? "success" : s === "failure" || s === "error" ? "failure" : "pending", ...(/^https?:\/\//.test(url) ? { url: url.slice(0, 500) } : {}) });
  }
  return out;
}

/**
 * Undo: what was shipped, reverted on top of the default branch as it is now. Straight to main pushes the revert there; otherwise
 * the revert goes up as a pull request of its own (it is shipped the project's way, as any change is).
 */
export async function revertShipped(p: { cwd: string; sha: string; toMain: boolean; title: string }): Promise<{ sha?: string; prUrl?: string; branch?: string }> {
  if (!SHA.test(p.sha)) throw new Error("Which commit?");
  const top = await topOf(p.cwd);
  const c = await copyOfDefault(top);
  try {
    await git(c.dir, ["fetch", "-q", "origin", p.sha]).catch(() => "");
    const parents = (await git(c.dir, ["rev-list", "--parents", "-n", "1", p.sha])).trim().split(" ").length - 1;
    try {
      await git(c.dir, ["revert", "--no-edit", ...(parents > 1 ? ["-m", "1"] : []), p.sha], 60_000);
    } catch (e) {
      await git(c.dir, ["revert", "--abort"]).catch(() => "");
      throw new Error(`It doesn't undo cleanly on ${c.def} any more (something since changed the same lines): ${(e as Error).message}`);
    }
    if (p.toMain) {
      await git(c.dir, ["push", "origin", `HEAD:refs/heads/${c.def}`], 180_000);
      return { sha: (await git(c.dir, ["rev-parse", "HEAD"])).trim() };
    }
    const branch = `friday/undo-${p.sha.slice(0, 7)}`;
    await git(c.dir, ["switch", "-q", "-C", branch]);
    const r = await publish(c.dir, { pr: true, title: p.title.slice(0, 200), body: `Undoes ${p.sha.slice(0, 7)}, shipped from Friday.` });
    return { branch, ...(r.prUrl ? { prUrl: r.prUrl } : {}) };
  } finally {
    await c.done();
  }
}

const parse = (t: string) => t.replace(/^v/, "").split(/[-.]/).slice(0, 3).map((n) => Number(n) || 0) as [number, number, number];
const newer = (a: string, b: string) => {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
};

/** The tag a release would use: package.json's version when it is ahead of the last tag, else the last tag's patch plus one. */
export function nextTag(last: string, pkgVersion: string): string {
  const v = last && TAG.test(last) ? last : "";
  const pkg = TAG.test(pkgVersion) ? `v${pkgVersion.replace(/^v/, "")}` : "";
  if (pkg && (!v || newer(pkg, v))) return pkg;
  if (!v) return "v0.1.0";
  const [a, b, c] = parse(v);
  return `${v.startsWith("v") ? "v" : ""}${a}.${b}.${c + 1}`;
}

/** A release of the default branch as it is: tagged, the tag pushed, and GitHub's release made with its own generated notes. */
export async function releaseDefault(p: { cwd: string; repo: string; tag?: string }): Promise<{ tag: string; url: string }> {
  const top = await topOf(p.cwd);
  const c = await copyOfDefault(top);
  try {
    await git(c.dir, ["fetch", "-q", "--tags", "origin"]).catch(() => "");
    const last = (await git(c.dir, ["describe", "--tags", "--abbrev=0"]).catch(() => "")).trim();
    const pkg = await readFile(path.join(c.dir, "package.json"), "utf8").then((t) => String((JSON.parse(t) as { version?: unknown }).version ?? ""), () => "");
    const tag = p.tag && TAG.test(p.tag) ? p.tag : nextTag(last, pkg);
    const taken = (await git(c.dir, ["tag", "-l", tag])).trim();
    if (taken) throw new Error(`${tag} is already a tag. Bump the version first, or name the tag.`);
    await git(c.dir, ["tag", "-a", tag, "-m", `Release ${tag}`]);
    await git(c.dir, ["push", "origin", `refs/tags/${tag}`], 120_000);
    const url = (await gh(c.dir, ["release", "create", tag, "--repo", p.repo, "--verify-tag", "--generate-notes", "--title", tag])).trim().split("\n").pop() ?? "";
    return { tag, url: url.slice(0, 500) };
  } finally {
    await c.done();
  }
}
