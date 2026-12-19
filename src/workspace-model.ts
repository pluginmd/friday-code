/**
 * Spec 32: workspaces. One record per isolated place a thread works in, made by one function on the runner (runner/workspaces.ts),
 * kept on the thread's lane in the session log (`workspace.state`), and shown as one line under the thread's title while it is
 * being made or set up (Arun, 2026-12-14: "Quickly split tasks into isolated environments, so multiple agents can work side by side
 * without interfering with each other").
 *
 * Pure: the runner, the server and the page all read the same shape and the same words from here.
 */

/** What the person picked. `folder` is the person's own folder (no workspace is made); the rest each make one. */
export type WorkspaceKind = "folder" | "worktree" | "container" | "machine";
export const WORKSPACE_KINDS: readonly WorkspaceKind[] = ["folder", "worktree", "container", "machine"];

export type WorkspaceState = "making" | "setting-up" | "ready" | "failed" | "parked" | "gone";
export type StepState = "waiting" | "running" | "done" | "skipped" | "failed";
/** The steps of making one, in order, as the live line names them. */
export type StepName = "make" | "env" | "deps" | "ports" | "setup";
export const STEP_WORDS: Record<StepName, string> = { make: "Making the worktree", env: "Copying env files", deps: "Dependencies", ports: "Ports", setup: "Setting up" };

/** How its dependency folders came to be: a copy-on-write clone, a link to the main checkout's, a fresh install, or none needed. */
export type DepsWay = "clone" | "link" | "install" | "none";

export interface SetupRun {
  /** `none`: the repo has no setup; `approval`: waiting for the person to allow it on this computer; `skipped`: worked on without it. */
  state: "none" | "approval" | "running" | "done" | "failed" | "skipped";
  /** The exact commands, as the file says them (for this computer's OS). */
  commands: string[];
  /** The one running now, or the one that failed. */
  at?: number;
  exit?: number;
  /** When it started and ended, ms. */
  since?: number;
  ended?: number;
  /** The end of what it printed, at most LOG_LINES lines. */
  log?: string[];
  /** The driver's first turn waits for it (`"wait": true`). */
  wait?: boolean;
  /** This computer's own setup (Environment) runs after it. */
  personal?: string;
  /** Read from another tool's file, for a repo with no setup of Friday's own: ".paradev/config.json" (other-setup.ts). */
  from?: string;
}

export interface WorkspaceInfo {
  /** 8 hex, the folder's own id. */
  id: string;
  kind: Exclude<WorkspaceKind, "folder">;
  /** The other computer's name when kind is `machine`; absent for this one. */
  machine?: string;
  /** Its tool runs in Friday's Docker sandbox, with only the worktree mounted. */
  boxed?: { network: boolean };
  /** The main checkout on the computer that holds it. */
  repo: string;
  /** The worktree folder. */
  path: string;
  branch: string;
  /** What it was cut from, and at which commit. */
  base?: string;
  baseSha?: string;
  /** What people read: the thread's title, short. */
  name: string;
  /** Its block of ports, first and last. */
  ports?: [number, number];
  state: WorkspaceState;
  /** The step it is on while making or setting up. */
  step?: { name: StepName; state: StepState; since: number };
  /** Why it failed, one line. */
  error?: string;
  deps?: DepsWay;
  setup?: SetupRun;
  /** Milliseconds from ask to ready. */
  madeIn?: number;
  /**
   * On another computer: its branch brought back to this one as a bundle (spec 32 section 7), into a worktree here on that branch, so
   * the result is reviewed and brought together where the conversation is.
   */
  back?: { branch: string; path: string; at: number; commits: number; changed: number };
  /** A multi-repo thread's other repos' copies, each a record of its own (dir-copies.ts), named by repo. */
  repos?: WorkspaceInfo[];
  at: number;
}

export const LOG_LINES = 200;
/** What the session log keeps of a setup's output: its end, enough to see why. The runner keeps LOG_LINES. */
const LOG_KEPT = 60;

const str = (v: unknown, n: number): string => (typeof v === "string" ? v.slice(0, n) : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined);

const STATES: readonly WorkspaceState[] = ["making", "setting-up", "ready", "failed", "parked", "gone"];
const STEP_STATES: readonly StepState[] = ["waiting", "running", "done", "skipped", "failed"];
const STEP_NAMES = Object.keys(STEP_WORDS) as StepName[];
const SETUP_STATES: readonly SetupRun["state"][] = ["none", "approval", "running", "done", "failed", "skipped"];
const DEPS: readonly DepsWay[] = ["clone", "link", "install", "none"];

/** A record as a runner sent it, kept only if it is whole and its fields are the right shape. */
export function cleanWorkspace(raw: unknown, nested = false): WorkspaceInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id, 16);
  const kind = oneOf(r.kind, ["worktree", "container", "machine"] as const);
  const state = oneOf(r.state, STATES);
  const path = str(r.path, 600);
  if (!/^[0-9a-z-]{4,16}$/.test(id) || !kind || !state || !path) return null;
  const ports = Array.isArray(r.ports) && r.ports.length === 2 && r.ports.every((p) => Number.isInteger(p) && p > 0 && p < 65536) ? ([r.ports[0], r.ports[1]] as [number, number]) : undefined;
  const st = r.step as Record<string, unknown> | undefined;
  const step = st && oneOf(st.name, STEP_NAMES) && oneOf(st.state, STEP_STATES) ? { name: st.name as StepName, state: st.state as StepState, since: num(st.since) ?? 0 } : undefined;
  const su = r.setup as Record<string, unknown> | undefined;
  const setupState = su ? oneOf(su.state, SETUP_STATES) : undefined;
  const setup: SetupRun | undefined =
    su && setupState
      ? {
          state: setupState,
          commands: Array.isArray(su.commands) ? su.commands.filter((c): c is string => typeof c === "string").slice(0, MAX_SETUP).map((c) => c.slice(0, MAX_SETUP_CHARS)) : [],
          ...(num(su.at) !== undefined ? { at: num(su.at)! } : {}),
          ...(num(su.exit) !== undefined ? { exit: num(su.exit)! } : {}),
          ...(num(su.since) !== undefined ? { since: num(su.since)! } : {}),
          ...(num(su.ended) !== undefined ? { ended: num(su.ended)! } : {}),
          ...(Array.isArray(su.log) ? { log: su.log.filter((l): l is string => typeof l === "string").slice(-LOG_KEPT).map((l) => l.slice(0, 400)) } : {}),
          ...(su.wait === true ? { wait: true } : {}),
          ...(str(su.personal, 400) ? { personal: str(su.personal, 400) } : {}),
          ...(/^\.[\w-]+\/[\w.-]+\.json$/.test(str(su.from, 80)) ? { from: str(su.from, 80) } : {}),
        }
      : undefined;
  const boxed = r.boxed && typeof r.boxed === "object" ? { network: (r.boxed as { network?: unknown }).network !== false } : undefined;
  return {
    id,
    kind,
    ...(str(r.machine, 60) ? { machine: str(r.machine, 60) } : {}),
    ...(boxed ? { boxed } : {}),
    repo: str(r.repo, 600),
    path,
    branch: str(r.branch, 120),
    ...(str(r.base, 120) ? { base: str(r.base, 120) } : {}),
    ...(/^[0-9a-f]{7,40}$/.test(str(r.baseSha, 40)) ? { baseSha: str(r.baseSha, 40) } : {}),
    name: str(r.name, 80) || str(r.branch, 80),
    ...(ports ? { ports } : {}),
    state,
    ...(step ? { step } : {}),
    ...(str(r.error, 300) ? { error: str(r.error, 300) } : {}),
    ...(oneOf(r.deps, DEPS) ? { deps: r.deps as DepsWay } : {}),
    ...(setup ? { setup } : {}),
    ...(num(r.madeIn) !== undefined ? { madeIn: num(r.madeIn)! } : {}),
    ...((): { back?: WorkspaceInfo["back"] } => {
      const b = r.back as Record<string, unknown> | undefined;
      return b && str(b.path, 600) && str(b.branch, 120) ? { back: { branch: str(b.branch, 120), path: str(b.path, 600), at: num(b.at) ?? 0, commits: num(b.commits) ?? 0, changed: num(b.changed) ?? 0 } } : {};
    })(),
    ...((): { repos?: WorkspaceInfo[] } => {
      if (!Array.isArray(r.repos) || nested) return {};
      const repos = r.repos.slice(0, 8).map((x) => cleanWorkspace(x, true)).filter((x): x is WorkspaceInfo => !!x);
      return repos.length ? { repos } : {};
    })(),
    at: num(r.at) ?? 0,
  };
}

/** The runner's `workspace` query parameter (JSON), as attach options: nothing when it isn't a whole record. */
export function workspaceParam(raw: string): { workspace?: WorkspaceInfo } {
  if (!raw) return {};
  try {
    const ws = cleanWorkspace(JSON.parse(raw));
    return ws ? { workspace: ws } : {};
  } catch {
    return {};
  }
}

/** A title as a branch name's middle: lowercase words joined by dashes, at most 40 characters, cut at a dash. */
export function titleSlug(title: string): string {
  const s = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (s.length <= 40) return s;
  const cut = s.slice(0, 40);
  const dash = cut.lastIndexOf("-");
  return (dash > 20 ? cut.slice(0, dash) : cut).replace(/-+$/, "");
}

/**
 * The branch a workspace is made on, from the thread's title (spec 32 section 3.2): `friday/<title>-<4 hex>`. The four hex keep two
 * threads with one title apart. A title with no letters or numbers in it gives the tool's own (`friday/claude-code-1a2b`).
 */
export function branchForTitle(title: string, id: string, fallback = "agent"): string {
  const mid = titleSlug(title) || titleSlug(fallback) || "agent";
  return `friday/${mid}-${id.slice(0, 4)}`;
}

/**
 * A thread's title from the person's first message in it, as a thread started from the home box is named from what was typed: its first
 * line, plain, cut at a word near 60 characters. Empty for a message with no words.
 */
export function titleFromMessage(text: string): string {
  const line = (text.split("\n").find((l) => l.trim()) ?? "").replace(/[`*_#>]+/g, "").replace(/\s+/g, " ").trim();
  if (line.length <= 60) return line;
  const cut = line.slice(0, 57);
  const at = cut.lastIndexOf(" ");
  return `${(at > 30 ? cut.slice(0, at) : cut).replace(/[,.;:!?-]+$/, "")}…`;
}

/**
 * The branch a renamed thread's worktree moves to (Arun, 2026-12-14: a linked thread opened with no task was "Claude Code beside
 * <parent>", and so was its branch): only a branch named for its old title (`friday/<old title>-<4 hex>`) follows, keeping its four
 * hex. A branch the person or its agent named stays as it is: null.
 */
export function branchAfterRename(branch: string, oldTitle: string, newTitle: string): string | null {
  const m = /^friday\/(.+)-([0-9a-f]{4})$/.exec(branch);
  if (!m || m[1] !== titleSlug(oldTitle)) return null;
  const next = branchForTitle(newTitle, m[2]!);
  return next === branch ? null : next;
}

/**
 * A workspace's folder as a person reads it (Arun, 2026-12-14: the sheet showed a long raw /private/var path): the home folder as ~, and a
 * long one by its last two folders ("…/worktrees/shop-1a2b3c4d"). The whole path stays a hover away.
 */
export function folderShown(p: string): string {
  const home = p.replace(/^\/private(?=\/var\/)/, "").replace(/^(?:\/Users|\/home)\/[^/]+(?=\/|$)/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/, "~");
  if (home.length <= 48) return home;
  const sep = home.includes("\\") && !home.includes("/") ? "\\" : "/";
  return `…${sep}${home.split(sep).filter(Boolean).slice(-2).join(sep)}`;
}

/** The shown name: the title, short. */
export const workspaceName = (title: string): string => {
  const t = title.replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 59).trimEnd()}…` : t;
};

const secs = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** The first word of a command, as the line names it: "pnpm install", not the whole line. */
export function commandShort(c: string): string {
  const words = c.trim().split(/\s+/);
  const keep = words.slice(0, words[1] && !/^["'`]/.test(words[1]) ? 2 : 1).join(" ");
  return keep.length > 32 ? `${keep.slice(0, 31)}…` : keep;
}

/**
 * The one live line under the thread's title while its workspace matters, or null once it doesn't (ready, set up, nothing to
 * say). `now` is the page's clock, so the seconds move. `tone`: `live` while something runs, `needs` when it waits on the person,
 * `failed` when something failed.
 */
export function workspaceLine(ws: WorkspaceInfo | undefined | null, now = Date.now()): { text: string; tone: "live" | "needs" | "failed" | "quiet" } | null {
  if (!ws) return null;
  const own = oneLine(ws, now);
  if (!ws.repos?.length || ws.state === "gone") return own;
  // A multi-repo thread: what most needs saying of any of its repos, named by repo ("Setting up api · pnpm install · 14 s").
  const rank = { needs: 0, failed: 1, live: 2, quiet: 3 } as const;
  const all = [own, ...ws.repos.filter((r) => r.state !== "gone").map((r) => oneLine(r, now, r.name))].filter((l): l is NonNullable<typeof l> => !!l);
  return all.sort((a, b) => rank[a.tone] - rank[b.tone])[0] ?? null;
}

function oneLine(ws: WorkspaceInfo, now: number, repo?: string): { text: string; tone: "live" | "needs" | "failed" | "quiet" } | null {
  if (ws.state === "gone") return { text: `Worktree removed; ${ws.branch} kept`, tone: "quiet" };
  if (ws.state === "failed") return { text: `Couldn't make the worktree${ws.error ? `: ${ws.error}` : ""}`, tone: "failed" };
  if (ws.state === "making" && ws.step) return { text: `${STEP_WORDS[ws.step.name]} · ${secs(now - ws.step.since)}`, tone: "live" };
  if (ws.state === "making") return { text: "Making the worktree", tone: "live" };
  const s = ws.setup;
  if (!s) return null;
  if (s.state === "approval") return { text: `${repo ?? "This repo"} wants to run ${s.commands.length} setup command${s.commands.length === 1 ? "" : "s"}`, tone: "needs" };
  if (s.state === "running") {
    const cmd = s.at !== undefined ? s.commands[s.at] : undefined;
    return { text: `Setting up${repo ? ` ${repo}` : ""}${cmd ? ` · ${commandShort(cmd)}` : ""} · ${secs(now - (s.since ?? now))}`, tone: "live" };
  }
  if (s.state === "failed") {
    const cmd = s.at !== undefined ? s.commands[s.at] : undefined;
    return { text: `Setup failed${repo ? ` in ${repo}` : ""}${cmd ? ` at "${commandShort(cmd)}"` : ""}${s.exit !== undefined ? ` (exit ${s.exit})` : ""}`, tone: "failed" };
  }
  return null;
}

/** The short mark a thread's header and sidebar row carry: nothing for a worktree here (the usual case says nothing). */
export function workspaceMark(ws: WorkspaceInfo | undefined | null): string | null {
  if (!ws) return null;
  if (ws.kind === "machine") return ws.machine ?? "Another computer";
  if (ws.kind === "container" || ws.boxed) return "Container";
  return null;
}

// ── The shared setup: a `workspace` block in .friday/actions.json (spec 32 section 4.1) ──────────────────────────────

export const MAX_SETUP = 10;
export const MAX_SETUP_CHARS = 2000;

/** A command, or one per OS: `{ "mac": "...", "windows": "...", "linux": "..." }`. */
export type SetupCommand = string | { mac?: string; windows?: string; linux?: string };

export interface WorkspaceBlock {
  setup: SetupCommand[];
  teardown: SetupCommand[];
  wait: boolean;
  ports: number;
}

export const DEFAULT_PORTS = 20;

const OS_KEY = (platform: string): "mac" | "windows" | "linux" => (platform === "darwin" ? "mac" : platform === "win32" ? "windows" : "linux");

/** A block's commands as this computer runs them: a per-OS entry with nothing for this OS is skipped. */
export function commandsFor(list: SetupCommand[], platform: string): string[] {
  const k = OS_KEY(platform);
  return list.flatMap((c) => {
    const s = typeof c === "string" ? c : c[k];
    return typeof s === "string" && s.trim() ? [s.trim()] : [];
  });
}

/**
 * The `workspace` block of an actions file, checked (max 10 commands, 2,000 characters each, one line each, no hidden characters).
 * One bad entry skips the whole block with a plain message: half a setup is worse than none. Null when there is no block.
 */
export function parseWorkspaceBlock(raw: unknown): { block: WorkspaceBlock | null; problems: { where: string; message: string; level: "error" | "warning" }[] } {
  if (raw === undefined) return { block: null, problems: [] };
  const where = "The workspace block";
  const fail = (message: string) => ({ block: null, problems: [{ where, message, level: "error" as const }] });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail('It should be an object like { "setup": ["npm install"] }.');
  const o = raw as Record<string, unknown>;
  const problems: { where: string; message: string; level: "error" | "warning" }[] = [];
  for (const k of Object.keys(o)) if (!["setup", "teardown", "wait", "ports"].includes(k)) problems.push({ where, message: `"${k}" isn't something the workspace block has. Ignored.`, level: "warning" });
  const list = (key: "setup" | "teardown"): SetupCommand[] | string => {
    const v = o[key];
    if (v === undefined) return [];
    const arr = typeof v === "string" ? [v] : v;
    if (!Array.isArray(arr)) return `"${key}" should be a list of commands.`;
    if (arr.length > MAX_SETUP) return `"${key}" has more than ${MAX_SETUP} commands.`;
    const out: SetupCommand[] = [];
    for (const [i, c] of arr.entries()) {
      const each = typeof c === "string" ? [c] : c && typeof c === "object" && !Array.isArray(c) ? Object.entries(c as Record<string, unknown>).map(([k, s]) => (["mac", "windows", "linux"].includes(k) && typeof s === "string" ? s : null)) : [null];
      if (each.some((s) => s === null)) return `"${key}" command ${i + 1} should be a line, or { "mac", "windows", "linux" } lines.`;
      for (const s of each as string[]) {
        if (/[\r\n]/.test(s)) return `"${key}" command ${i + 1} should be one line. Use more entries for more steps.`;
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/.test(s)) return `"${key}" command ${i + 1} has a hidden or control character in it.`;
        if (s.length > MAX_SETUP_CHARS) return `"${key}" command ${i + 1} is longer than ${MAX_SETUP_CHARS} characters.`;
      }
      out.push(typeof c === "string" ? c.trim() : (c as SetupCommand));
    }
    return out;
  };
  const setup = list("setup");
  if (typeof setup === "string") return fail(setup);
  const teardown = list("teardown");
  if (typeof teardown === "string") return fail(teardown);
  let ports = DEFAULT_PORTS;
  if (o.ports !== undefined) {
    if (Number.isInteger(o.ports) && (o.ports as number) >= 1 && (o.ports as number) <= 50) ports = o.ports as number;
    else problems.push({ where, message: `"ports" should be a whole number from 1 to 50. Using ${DEFAULT_PORTS}.`, level: "warning" });
  }
  if (o.wait !== undefined && typeof o.wait !== "boolean") problems.push({ where, message: '"wait" should be true or false. Using false.', level: "warning" });
  return { block: { setup, teardown, wait: o.wait === true, ports }, problems };
}

/**
 * What a person approves: the exact text of the setup and teardown commands, as one string. Any change to it asks again (spec 32
 * section 4.2). The repo's key goes in front, so approving one repo's `npm install` doesn't approve another's.
 */
export function setupText(block: Pick<WorkspaceBlock, "setup" | "teardown">): string {
  return JSON.stringify({ setup: block.setup, teardown: block.teardown });
}

/** The variables every setup command and every process in a workspace is given (spec 32 section 4.3), Conductor's and Paradev's names too. */
export function workspaceVars(w: { repo: string; path: string; name: string; branch: string; thread?: string; ports?: [number, number] }): Record<string, string> {
  return {
    FRIDAY_ROOT_PATH: w.repo,
    FRIDAY_WORKSPACE_PATH: w.path,
    FRIDAY_WORKSPACE_NAME: w.name,
    FRIDAY_BRANCH: w.branch,
    ...(w.thread ? { FRIDAY_THREAD: w.thread } : {}),
    ...(w.ports ? { PORT: String(w.ports[0]), FRIDAY_PORT_FIRST: String(w.ports[0]), FRIDAY_PORT_COUNT: String(w.ports[1] - w.ports[0] + 1), CONDUCTOR_PORT: String(w.ports[0]) } : {}),
    CONDUCTOR_ROOT_PATH: w.repo,
    CONDUCTOR_WORKSPACE_PATH: w.path,
    CONDUCTOR_WORKSPACE_NAME: w.name,
    SUPERSET_ROOT_PATH: w.repo,
    SUPERSET_WORKSPACE_PATH: w.path,
    SUPERSET_WORKSPACE_NAME: w.name,
    PARADEV_ROOT_PATH: w.repo,
    PARADEV_WORKSPACE_PATH: w.path,
    PARADEV_WORKSPACE_NAME: w.name,
    // Cursor's worktrees.json setup copies files from here.
    ROOT_WORKTREE_PATH: w.repo,
  };
}

/**
 * A first `workspace` block for a repo with none, from what it has (spec 32 section 4.1, "Set up workspaces"): its lockfile's
 * install, a database migrate script, compose services. No model call.
 */
export function proposeWorkspace(raw: { files: string[]; pkg?: string | null }): WorkspaceBlock {
  const has = (f: string) => raw.files.includes(f);
  const setup: SetupCommand[] = [];
  if (has("pnpm-lock.yaml")) setup.push("pnpm install --prefer-offline");
  else if (has("yarn.lock")) setup.push("yarn install --prefer-offline");
  else if (has("bun.lock") || has("bun.lockb")) setup.push("bun install");
  else if (has("package-lock.json")) setup.push("npm ci --prefer-offline --no-audit");
  else if (has("package.json")) setup.push("npm install --no-audit");
  if (has("uv.lock")) setup.push("uv sync");
  else if (has("poetry.lock")) setup.push("poetry install");
  else if (has("requirements.txt")) setup.push({ mac: "python3 -m venv .venv && .venv/bin/pip install -r requirements.txt", linux: "python3 -m venv .venv && .venv/bin/pip install -r requirements.txt", windows: "python -m venv .venv; .venv\\Scripts\\pip install -r requirements.txt" });
  if (has(".gitmodules")) setup.unshift("git submodule update --init");
  let scripts: Record<string, unknown> = {};
  try {
    scripts = ((JSON.parse(raw.pkg ?? "null") as { scripts?: Record<string, unknown> } | null)?.scripts ?? {}) as Record<string, unknown>;
  } catch {
    /* no scripts */
  }
  const pm = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lock") || has("bun.lockb") ? "bun run" : "npm run";
  const migrate = ["db:migrate", "migrate", "prisma:migrate"].find((k) => typeof scripts[k] === "string");
  if (migrate) setup.push(`${pm} ${migrate}`);
  const teardown: SetupCommand[] = has("docker-compose.yml") || has("compose.yaml") || has("docker-compose.yaml") ? ["docker compose down"] : [];
  return { setup, teardown, wait: false, ports: DEFAULT_PORTS };
}
