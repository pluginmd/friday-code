import { warmCaches } from "./warm-caches.js";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { lstat, readFile, readdir, readlink, realpath, rename, rm, symlink, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { parseActions, ACTIONS_PATH } from "../project-actions.js";
import { CURSOR_FILE, PARADEV_FILES, parseCursorWorktrees, parseParadev, type OtherSetup } from "../other-setup.js";
import { commandsFor, LOG_LINES, proposeWorkspace, setupText, workspaceName, workspaceVars, type DepsWay, type SetupRun, type WorkspaceBlock, type WorkspaceInfo, type WorkspaceKind } from "../workspace-model.js";
import { childEnv } from "./adapters.js";
import { NON_INTERACTIVE, shellLine } from "./background.js";
import { folderSetup, folderVars } from "./environment.js";
import { addWorktree, dropWorktree, onWorktreeGone, parkLane, type WorktreeHow } from "./git.js";
import { copiesOf } from "./dir-copies.js";
import { BLOCK, stackFor } from "./stack.js";

/**
 * Spec 32: one workspace record and one path for every parallel path (linked threads, Race, hubs, split big tasks, limit hand-off).
 * Each calls the runner's `start` with a worktree; the copy is made here (makeWorkspace), named for the thread's title, kept in the
 * worktrees folder (never the temp folder), recorded in one file, and set up from the repo's shared `workspace` block once this
 * computer has allowed its exact text. The lane's runner sends the record to the session as it changes (`workspace.state`), so the
 * thread shows one live line while it is being made or set up.
 *
 * The record points at what already keeps a copy's parts (its stack in stacks.json, its parked record), and moves none of them.
 */

const stateDir = () => process.env.FRIDAY_STATE_DIR || path.join(homedir(), ".friday");
const FILE = () => process.env.FRIDAY_WORKSPACES ?? path.join(stateDir(), "workspaces.json");
/** What this computer allowed to run, per repo, by the hash of the exact text (spec 32 section 4.2). Never synced. */
const APPROVED = () => path.join(stateDir(), "approved-setup.json");
/** Records kept: the newest this many, the rest dropped (their folders are long gone or parked). */
const KEEP = 400;
/** Setup runs over this long are said, never killed by themselves (spec 32 section 9). */
export const SETUP_SLOW_MS = 10 * 60_000;
/** Teardown is held to this, then removal goes ahead. */
export const TEARDOWN_MS = 60_000;

function readAll(): Record<string, WorkspaceInfo & { log?: string[] }> {
  try {
    return JSON.parse(readFileSync(FILE(), "utf8")) as Record<string, WorkspaceInfo>;
  } catch {
    return {};
  }
}
function writeAll(all: Record<string, WorkspaceInfo>): void {
  const entries = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP);
  mkdirSync(path.dirname(FILE()), { recursive: true, mode: 0o700 });
  const tmp = `${FILE()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(Object.fromEntries(entries), null, 1), { mode: 0o600 });
  renameSync(tmp, FILE());
}

const key = (dir: string) => path.resolve(dir);

/** A folder as the disk spells it (a Mac's /var is /private/var, and git says the latter), its missing end kept as it is. */
function realKey(dir: string): string {
  const at = key(dir);
  try {
    return realpathSync.native(at);
  } catch {
    const up = path.dirname(at);
    return up === at ? at : path.join(realKey(up), path.basename(at));
  }
}

/** The record's own key for `dir`: by the path given, or by the disk's spelling of it. */
function recordKey(all: Record<string, WorkspaceInfo>, dir: string): string | undefined {
  for (const at of [...new Set([key(dir), realKey(dir)])]) {
    if (all[at]) return at;
    const hit = Object.keys(all).find((p) => at.startsWith(p + path.sep));
    if (hit) return hit;
  }
  return undefined;
}

/** The record of the workspace `dir` is (or is in), if it has one. */
export function workspaceAt(dir: string | undefined): (WorkspaceInfo & { log?: string[] }) | null {
  if (!dir) return null;
  const all = readAll();
  const k = recordKey(all, dir);
  return k ? all[k]! : null;
}

/** Every record here, newest first; one whose folder went another way (moved to the trash, deleted by hand) reads as gone. */
export function listWorkspaces(): WorkspaceInfo[] {
  return Object.values(readAll())
    .map((w) => (w.state !== "gone" && w.state !== "parked" && !existsSync(w.path) ? { ...w, state: "gone" as const } : w))
    .sort((a, b) => b.at - a.at);
}

/** Who hears a workspace change: the lane's runner, which sends it to the session. By folder. */
const listeners = new Map<string, Set<(ws: WorkspaceInfo) => void>>();
export function onWorkspace(dir: string, fn: (ws: WorkspaceInfo) => void): () => void {
  const k = recordKey(readAll(), dir) ?? key(dir);
  const set = listeners.get(k) ?? new Set();
  set.add(fn);
  listeners.set(k, set);
  return () => void set.delete(fn);
}

/** The record changed, kept and told. The full log stays here; the session gets the record with its log's end (cleanWorkspace). */
export function patchWorkspace(dir: string, patch: Partial<WorkspaceInfo> & { log?: string[] }): WorkspaceInfo | null {
  const all = readAll();
  const k = recordKey(all, dir);
  if (!k) return null;
  const next = { ...all[k]!, ...patch, at: Date.now() };
  all[k] = next;
  writeAll(all);
  for (const fn of listeners.get(k) ?? []) fn(next);
  return next;
}

function putWorkspace(ws: WorkspaceInfo): void {
  const all = readAll();
  all[key(ws.path)] = ws;
  writeAll(all);
}

// ── The shared setup and its approval ─────────────────────────────────────────────────────────────────────────────────

/** The repo's `workspace` block, as the worktree's own copy of `.friday/actions.json` says it (setup is read from the new copy). */
export async function workspaceBlock(dir: string): Promise<WorkspaceBlock | null> {
  const text = await readFile(path.join(dir, ACTIONS_PATH), "utf8").catch(() => null);
  return text ? (parseActions(text).workspace ?? null) : null;
}

const small = (f: string) => readFile(f, "utf8").then((t) => (t.length > 100_000 ? null : t), () => null);

/**
 * Setup written for another tool (other-setup.ts), for a repo with no block of Friday's own: Paradev's `.paradev/config.json` (or its
 * older `.superset/config.json`), with its per-computer file and the repo's `config.local.json`, else Cursor's `.cursor/worktrees.json`.
 * Read from the copy, then the main checkout (`repo`), where an ignored local file lives.
 */
export async function otherSetup(dir: string, repo = dir): Promise<OtherSetup | null> {
  for (const f of PARADEV_FILES) {
    const folder = path.dirname(f);
    const config = (await small(path.join(dir, f))) ?? (await small(path.join(repo, f)));
    const user = await small(path.join(homedir(), ".paradev", "projects", path.resolve(repo).replace(/^[A-Za-z]:/, ""), "config.json"));
    const local = (await small(path.join(dir, folder, "config.local.json"))) ?? (await small(path.join(repo, folder, "config.local.json")));
    if (config === null && local === null && (user === null || folder !== ".paradev")) continue;
    const scripts = (await readdir(path.join(dir, folder)).catch(() => [] as string[])).filter((n) => /^(setup|teardown|run)\.sh$/.test(n));
    const got = parseParadev({ config, user: folder === ".paradev" ? user : null, local, dir: folder, scripts });
    if (got) return got;
  }
  const cursor = (await small(path.join(dir, CURSOR_FILE))) ?? (await small(path.join(repo, CURSOR_FILE)));
  return cursor ? parseCursorWorktrees(cursor) : null;
}

/** The setup a copy is made ready by: Friday's own block, which always wins, else another tool's, with the file it came from. */
export async function setupBlock(dir: string, repo = dir): Promise<{ block: WorkspaceBlock; from?: string } | null> {
  const own = await workspaceBlock(dir);
  if (own) return { block: own };
  const other = await otherSetup(dir, repo);
  return other ? { block: other.block, from: other.from } : null;
}

/** The key a repo's approval is kept under: its main checkout's folder, as this computer spells it. */
const repoKey = (repo: string) => key(repo);
const hashOf = (repo: string, block: Pick<WorkspaceBlock, "setup" | "teardown">) => createHash("sha256").update(`${repoKey(repo)}\n${setupText(block)}`).digest("hex");

function readApproved(): Record<string, { hash: string; at: number; commands: string[] }> {
  try {
    return JSON.parse(readFileSync(APPROVED(), "utf8")) as Record<string, { hash: string; at: number; commands: string[] }>;
  } catch {
    return {};
  }
}

/** Whether this computer allowed exactly this text for this repo. Any change to it asks again. */
export function setupApproved(repo: string, block: Pick<WorkspaceBlock, "setup" | "teardown">): boolean {
  return readApproved()[repoKey(repo)]?.hash === hashOf(repo, block);
}

/** "Allow on this computer": only ever from the person's own press (an agent has no way to call it: local-api's page-only methods). */
export function approveSetup(repo: string, block: Pick<WorkspaceBlock, "setup" | "teardown">): void {
  const all = readApproved();
  all[repoKey(repo)] = { hash: hashOf(repo, block), at: Date.now(), commands: commandsFor([...block.setup, ...block.teardown], process.platform) };
  mkdirSync(path.dirname(APPROVED()), { recursive: true, mode: 0o700 });
  writeFileSync(APPROVED(), JSON.stringify(all, null, 1), { mode: 0o600 });
}

/** The repos this computer allowed setup for, for Settings › Workspaces, with Revoke. */
export function approvedSetups(): { repo: string; at: number; commands: string[] }[] {
  return Object.entries(readApproved()).map(([repo, a]) => ({ repo, at: a.at, commands: a.commands }));
}
export function revokeSetup(repo: string): boolean {
  const all = readApproved();
  if (!all[repoKey(repo)]) return false;
  delete all[repoKey(repo)];
  writeFileSync(APPROVED(), JSON.stringify(all, null, 1), { mode: 0o600 });
  return true;
}

// ── Dependencies: a copy-on-write clone when the lockfile matches (spec 32 section 4.6) ──────────────────────────────

const LOCKFILES = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "uv.lock", "poetry.lock"];
const sha = async (f: string) => {
  const b = await readFile(f).catch(() => null);
  return b ? createHash("sha1").update(b).digest("hex") : null;
};

/** Same lockfile in the copy as in the main checkout, `none` with no lockfile, `differs` when the branch changed its dependencies. */
export async function lockfileMatch(root: string, dir: string): Promise<"same" | "differs" | "none"> {
  for (const f of LOCKFILES) {
    const [a, b] = await Promise.all([sha(path.join(root, f)), sha(path.join(dir, f))]);
    if (a === null && b === null) continue;
    return a === b ? "same" : "differs";
  }
  return "none";
}

/** Whether this disk clones files copy-on-write: APFS on a Mac. Btrfs and XFS reflinks are left to `cp --reflink` where it says it worked. */
const canClone = () => process.platform === "darwin" || process.platform === "linux";

const runQuiet = (bin: string, args: string[], cwd: string, ms: number) =>
  new Promise<boolean>((resolve) => {
    const p = spawn(bin, args, { cwd, stdio: "ignore", windowsHide: true });
    const t = setTimeout(() => p.kill("SIGKILL"), ms);
    p.on("error", () => (clearTimeout(t), resolve(false)));
    p.on("exit", (c) => (clearTimeout(t), resolve(c === 0)));
  });

const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Half-made clones a runner killed mid-copy left (Friday quit for a reinstall) in a folder: `<prefix><pid>` whose pid is gone. */
async function sweepClones(folder: string, prefix: string): Promise<void> {
  for (const name of await readdir(folder).catch(() => [] as string[])) {
    if (!name.startsWith(prefix)) continue;
    const pid = Number(name.slice(prefix.length));
    if (pid && pid !== process.pid && !pidAlive(pid)) await rm(path.join(folder, name), { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The copy's node_modules made its own: a copy-on-write clone of the main checkout's (no new disk until something changes, about
 * 4.5 s for 31,000 files on Arun's Mac), swapped for the link it had. Made beside the copy, not in it, and swapped in by rename, so
 * the agent never sees a half-made folder, and git never does either: made inside the copy (as `.node_modules.friday-<pid>`, which
 * no ignore rule matched), the lane's first checkpoint, taken while it was cloning, saved its files (23 of 370 checkpoints, one
 * with 7,606 files, 2026-12-14), and every diff listed them as the thread's changes. False when this disk can't clone (the link
 * stays, read-only for agents: see depsWriteGuard).
 */
export async function cloneDeps(root: string, dir: string): Promise<boolean> {
  if (!canClone()) return false;
  const link = path.join(dir, "node_modules");
  const from = path.join(root, "node_modules");
  if (!(await lstat(link).then((s) => s.isSymbolicLink(), () => false))) return false;
  const real = await realpath(from).catch(() => null);
  if (!real) return false;
  const prefix = `.${path.basename(dir)}.node_modules.friday-`;
  const tmp = path.join(path.dirname(dir), `${prefix}${process.pid}`);
  await rm(tmp, { recursive: true, force: true }).catch(() => {});
  await sweepClones(path.dirname(dir), prefix);
  await sweepClones(dir, ".node_modules.friday-"); // where the clone was made before
  const ok = process.platform === "darwin" ? await runQuiet("cp", ["-c", "-R", real + "/", tmp], dir, 5 * 60_000) : await runQuiet("cp", ["-R", "--reflink=always", real + "/", tmp], dir, 5 * 60_000);
  if (!ok) {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
    return false;
  }
  // A stray node_modules/node_modules link in the main checkout (one pointed at another checkout's install) rides along in every
  // clone, and ESM resolution looks there first, so a second React loads and hook tests fail. Never a real part of an install.
  const nested = path.join(tmp, "node_modules");
  if (await lstat(nested).then((s) => s.isSymbolicLink(), () => false)) await unlink(nested).catch(() => {});
  // The link out, the clone in: never recursively through the link, so the person's own node_modules can't be reached.
  if (!(await lstat(link).then((s) => s.isSymbolicLink(), () => false))) {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
    return false;
  }
  const was = await readlink(link).catch(() => from);
  await unlink(link).catch(() => {});
  const moved = await rename(tmp, link).then(
    () => true,
    () => false,
  );
  if (!moved) {
    // Not swapped in (another disk after all): the link it had goes back, so the copy still has its dependencies.
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
    if (!existsSync(link)) await symlink(was, link).catch(() => {});
    return false;
  }
  return existsSync(link) && !(await lstat(link).then((s) => s.isSymbolicLink(), () => true));
}

/** A command that installs or changes dependencies: the first one in a copy whose dependencies are a link turns the link into its own install. */
export const INSTALL_COMMAND = /(^|[;&|]\s*|\s)(npm\s+(i|install|ci|add|uninstall|rm|update|up)\b|pnpm\s+(i|install|add|remove|rm|update|up)\b|yarn(\s+(install|add|remove|upgrade))?\s*($|[;&|])|yarn\s+(add|remove|upgrade|install)\b|bun\s+(i|install|add|remove)\b|pip3?\s+install\b|uv\s+(add|sync|pip\s+install)\b|poetry\s+(add|install|remove)\b)/;

/**
 * Before an install command runs in one of Friday's copies: the dependency links it has (to the person's own folders) come out, so
 * the install writes a real folder of the copy's own and never into the person's (spec 32 section 4.6 item 2). Returns the links
 * taken out. Only links, never a real folder; only in a copy with a workspace record.
 */
export async function depsWriteGuard(cwd: string, command: string): Promise<string[]> {
  if (!INSTALL_COMMAND.test(command)) return [];
  const ws = workspaceAt(cwd);
  if (!ws) return [];
  const out: string[] = [];
  for (const rel of ["node_modules", ".venv", "venv"]) {
    const p = path.join(ws.path, rel);
    if (await lstat(p).then((s) => s.isSymbolicLink(), () => false)) {
      await unlink(p).catch(() => {});
      out.push(rel);
    }
  }
  if (out.length) patchWorkspace(ws.path, { deps: "install" });
  return out;
}

// ── Making one ────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface MakeWorkspace {
  /** The folder it is a copy of. */
  cwd: string;
  /** The lane's name (the tool's, "Race · A · Codex"), as the copy was named before: the branch's fallback. */
  name?: string;
  /** The thread's title: the branch and the shown name. */
  title?: string;
  carry?: boolean;
  on?: { branch: string; base?: string };
  kind?: Exclude<WorkspaceKind, "folder">;
  boxed?: { network: boolean };
  /** The other computer's name, when it is one (another of yours made it here for that one). */
  machine?: string;
}

/**
 * The one function every parallel path's copy is made by. Makes the worktree (a spare when there is one), records it, starts its
 * dependency clone, and decides its setup: none, waiting on the person's approval, or ready to run once the lane is there (runSetup).
 */
export async function makeWorkspace(o: MakeWorkspace): Promise<{ made: Awaited<ReturnType<typeof addWorktree>>; ws: WorkspaceInfo }> {
  const t0 = Date.now();
  let step: WorkspaceInfo["step"] = { name: "make", state: "running", since: t0 };
  const how: WorktreeHow = { ...(o.title ? { title: o.title } : {}), onStep: (name) => (step = { name, state: "running", since: Date.now() }) };
  const made = await addWorktree(o.cwd, o.name, o.carry === true, o.on, how);
  const top = made.repo?.root ?? made.path;
  const id = path.basename(top).match(/([0-9a-f]{8})$/)?.[1] ?? createHash("sha1").update(top).digest("hex").slice(0, 8);
  const stack = stackFor(top);
  const base = (await readFile(path.join(made.root, ".git", "HEAD"), "utf8").catch(() => "")).match(/ref: refs\/heads\/(.+)/)?.[1]?.trim();
  const found = await setupBlock(top, made.root);
  const block = found?.block ?? null;
  const commands = block ? commandsFor(block.setup, process.platform) : [];
  const personal = folderSetup(made.root);
  const setup: SetupRun | undefined = commands.length
    ? { state: setupApproved(made.root, block!) ? "running" : "approval", commands, ...(found?.from ? { from: found.from } : {}), ...(block!.wait ? { wait: true } : {}), ...(personal.autoSetup ? { personal: personal.setup } : {}) }
    : personal.autoSetup
      ? { state: "running", commands: [], personal: personal.setup }
      : undefined;
  const lock = await lockfileMatch(made.root, top);
  const linked = await lstat(path.join(top, "node_modules")).then((s) => s.isSymbolicLink(), () => false);
  const deps: DepsWay = !linked ? "none" : "link";
  const ws: WorkspaceInfo = {
    id,
    kind: o.kind ?? (o.boxed ? "container" : "worktree"),
    ...(o.machine ? { machine: o.machine } : {}),
    ...(o.boxed ? { boxed: o.boxed } : {}),
    repo: made.root,
    path: top,
    branch: made.branch,
    ...(o.on?.base ? { base: o.on.base } : base ? { base } : {}),
    ...(made.baseSha ? { baseSha: made.baseSha } : {}),
    name: workspaceName(o.title || o.name || made.branch),
    ...(stack ? { ports: [stack.ports, stack.ports + BLOCK - 1] as [number, number] } : {}),
    state: setup?.state === "running" ? "setting-up" : "ready",
    deps,
    ...(setup ? { setup } : {}),
    madeIn: Date.now() - t0,
    at: Date.now(),
  };
  void step;
  putWorkspace(ws);
  // Its own node_modules: a clone when the lockfile matches; a different lockfile is the setup's install to make (the link comes out
  // when it runs); otherwise the link stays, read-only for agents.
  // Its check caches warm from the main checkout's (warm-caches.ts; the checks research, recommendation 7).
  void warmCaches(made.root, top).catch(() => 0);
  if (linked && lock === "same") void cloneDeps(made.root, top).then((ok) => ok && patchWorkspace(top, { deps: "clone" }));
  else if (linked && lock === "differs" && commands.some((c) => INSTALL_COMMAND.test(c))) void depsWriteGuard(top, commands.find((c) => INSTALL_COMMAND.test(c))!);
  return { made, ws };
}

/** Setup runs going now, by folder, so a second Retry doesn't run it twice and Stop setup can stop it. */
const running = new Map<string, { kill: () => void }>();

/**
 * The workspace's setup, run in its folder once its lane is attached (or at once for Retry): the shared block's commands in order,
 * the first failure stopping the list, then this computer's own setup (Environment) after it. Each command gets the workspace's
 * variables (FRIDAY_*, PORT, and Conductor's and Paradev's names). The record says each step as it goes; the log's end is kept.
 */
export async function runSetup(dir: string, thread?: string): Promise<WorkspaceInfo | null> {
  const ws = workspaceAt(dir);
  if (!ws?.setup || ws.setup.state !== "running" || running.has(key(ws.path))) return ws;
  const s = ws.setup;
  const env = { ...childEnv(), ...folderVars(ws.path), ...NON_INTERACTIVE, ...workspaceVars({ repo: ws.repo, path: ws.path, name: ws.name, branch: ws.branch, ...(thread ? { thread } : {}), ...(ws.ports ? { ports: ws.ports } : {}) }), CI: "1" };
  const log: string[] = [];
  const keep = (chunk: string) => {
    for (const l of chunk.split(/\r?\n/)) if (l.trim()) log.push(l.length > 400 ? `${l.slice(0, 399)}…` : l);
    if (log.length > LOG_LINES) log.splice(0, log.length - LOG_LINES);
  };
  let stopped = false;
  const since = Date.now();
  const list = [...s.commands, ...(s.personal ? [s.personal] : [])];
  // Submodules first, when the repo has them: a worktree has none checked out.
  if (existsSync(path.join(ws.path, ".gitmodules")) && !list.some((c) => /git\s+submodule/.test(c))) list.unshift("git submodule update --init");
  patchWorkspace(ws.path, { state: "setting-up", setup: { ...s, since, at: 0, log: [] } });
  for (let i = 0; i < list.length; i++) {
    const cmd = list[i]!;
    // The setup's install takes the link out first, so it installs a folder of the copy's own (never into the person's).
    await depsWriteGuard(ws.path, cmd);
    const at = Math.min(i, s.commands.length ? s.commands.length - 1 : 0);
    patchWorkspace(ws.path, { setup: { ...s, since, at: i < s.commands.length ? i : at, log: log.slice(-60) } });
    keep(`$ ${cmd}`);
    const exit = await new Promise<number>((resolve) => {
      const { bin, args } = shellLine(cmd);
      const p = spawn(bin, args, { cwd: ws.path, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
      running.set(key(ws.path), {
        kill: () => {
          stopped = true;
          try {
            if (p.pid && process.platform !== "win32") process.kill(-p.pid, "SIGTERM");
            else p.kill();
          } catch {
            p.kill();
          }
        },
      });
      let last = 0;
      const tell = () => {
        if (Date.now() - last < 700) return;
        last = Date.now();
        patchWorkspace(ws.path, { setup: { ...s, since, at: i < s.commands.length ? i : at, log: log.slice(-60) } });
      };
      p.stdout.on("data", (d: Buffer) => (keep(String(d)), tell()));
      p.stderr.on("data", (d: Buffer) => (keep(String(d)), tell()));
      p.on("error", (e) => (keep(e.message), resolve(127)));
      p.on("exit", (c, sig) => resolve(c ?? (sig ? 130 : 1)));
    });
    running.delete(key(ws.path));
    if (stopped) {
      keep("Stopped.");
      return patchWorkspace(ws.path, { state: "ready", setup: { ...s, state: "failed", at: i < s.commands.length ? i : at, exit, since, ended: Date.now(), log: log.slice(-60) }, log });
    }
    if (exit !== 0) return patchWorkspace(ws.path, { state: "ready", setup: { ...s, state: "failed", at: i < s.commands.length ? i : at, exit, since, ended: Date.now(), log: log.slice(-60) }, log });
  }
  return patchWorkspace(ws.path, { state: "ready", setup: { ...s, state: "done", since, ended: Date.now(), log: log.slice(-60) }, log });
}

export function stopSetup(dir: string): boolean {
  const ws = workspaceAt(dir);
  const r = ws ? running.get(key(ws.path)) : undefined;
  r?.kill();
  return !!r;
}

/** The person's say on a workspace's setup, from its sheet or its line. */
export async function workspaceAct(dir: string, act: "approve" | "retry" | "skip" | "stop", thread?: string): Promise<WorkspaceInfo | null> {
  const ws = workspaceAt(dir);
  if (!ws) throw new Error("That workspace isn't on this computer any more.");
  if (act === "stop") return (stopSetup(ws.path), workspaceAt(ws.path));
  if (act === "skip") return patchWorkspace(ws.path, { state: "ready", setup: { ...(ws.setup ?? { commands: [] }), state: "skipped" } });
  const found = await setupBlock(ws.path, ws.repo);
  const block = found?.block ?? null;
  const from = found?.from ? { from: found.from } : {};
  const commands = block ? commandsFor(block.setup, process.platform) : [];
  if (act === "approve") {
    if (!block || !commands.length) throw new Error("This repo has no setup to allow.");
    approveSetup(ws.repo, block);
  } else if (block && commands.length && !setupApproved(ws.repo, block)) {
    // A retry runs only what this computer allowed: the file changed since, so it asks again.
    return patchWorkspace(ws.path, { state: "ready", setup: { ...(ws.setup ?? {}), state: "approval", commands, ...from } });
  }
  const personal = folderSetup(ws.repo);
  if (!commands.length && !personal.autoSetup) return patchWorkspace(ws.path, { state: "ready", setup: { state: "none", commands: [] } });
  patchWorkspace(ws.path, { state: "setting-up", setup: { state: "running", commands, ...from, ...(block?.wait ? { wait: true } : {}), ...(personal.autoSetup ? { personal: personal.setup } : {}) } });
  return runSetup(ws.path, thread);
}

/** The full setup log (the session keeps only its end). */
export function setupLog(dir: string): string[] {
  return workspaceAt(dir)?.log ?? [];
}

/**
 * The repo's teardown, run before its workspace is dropped or parked: only what this computer allowed, 60 s at most, and a failure
 * never keeps the folder (Paradev's rule). Said in the record.
 */
export async function teardown(dir: string): Promise<"none" | "done" | "failed"> {
  const ws = workspaceAt(dir);
  if (!ws) return "none";
  const block = (await setupBlock(ws.path, ws.repo))?.block ?? null;
  const list = block ? commandsFor(block.teardown, process.platform) : [];
  if (!list.length || !setupApproved(ws.repo, block!)) return "none";
  const env = { ...childEnv(), ...folderVars(ws.path), ...NON_INTERACTIVE, ...workspaceVars({ repo: ws.repo, path: ws.path, name: ws.name, branch: ws.branch, ...(ws.ports ? { ports: ws.ports } : {}) }) };
  const end = Date.now() + TEARDOWN_MS;
  for (const cmd of list) {
    const ok = await new Promise<boolean>((resolve) => {
      const { bin, args } = shellLine(cmd);
      const p = spawn(bin, args, { cwd: ws.path, env, stdio: "ignore", windowsHide: true });
      const t = setTimeout(() => (p.kill("SIGKILL"), resolve(false)), Math.max(1000, end - Date.now()));
      p.on("error", () => (clearTimeout(t), resolve(false)));
      p.on("exit", (c) => (clearTimeout(t), resolve(c === 0)));
    });
    if (!ok) return "failed";
  }
  return "done";
}

// Every copy that goes (dropped or parked, git.ts) runs its teardown first, and its record says so.
// A thread's other repos' copies (dir-copies.ts) go with its own: parked with it, or removed with it, their work saved first
// (git.ts saveWork), and made again where they were when the thread starts again.
onWorktreeGone(async (dir, how) => {
  const ws = workspaceAt(dir);
  if (ws) {
    await teardown(dir).catch(() => "failed");
    patchWorkspace(dir, { state: how === "parked" ? "parked" : "gone" });
  }
  for (const other of await copiesOf(dir).catch(() => [] as string[])) {
    if (!existsSync(other)) continue;
    if (how === "parked") await parkLane(other).catch(() => "failed");
    else await dropWorktree(other, true).catch(() => false);
  }
});

/** A first `workspace` block for a repo with none (the Environment sheet's "Set up workspaces"), from its files. No model call. */
export async function proposeFor(dir: string): Promise<WorkspaceBlock> {
  const files = await readdir(dir).catch(() => [] as string[]);
  const pkg = await readFile(path.join(dir, "package.json"), "utf8").catch(() => null);
  return proposeWorkspace({ files, pkg });
}
