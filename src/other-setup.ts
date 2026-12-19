import { parseWorkspaceBlock, type SetupCommand, type WorkspaceBlock } from "./workspace-model.js";

/**
 * Setup written for other tools (Arun, 2026-12-18: "Read setup written for other tools"). A repo set up for Paradev (formerly Superset)
 * or Cursor's worktrees already says how a new copy is made ready; with no `workspace` block of Friday's own, Friday reads theirs, behind
 * the same "Allow on this computer", and says where it came from. Friday's own block always wins.
 *
 * Pure: the runner reads the files (runner/workspaces.ts otherSetup) and hands their text here. Every command still goes through
 * parseWorkspaceBlock's checks (ten at most, one line each, no hidden characters), so a file that is wrong anywhere gives nothing.
 */

export interface OtherSetup {
  /** The file it came from, as the sheet names it: ".paradev/config.json". */
  from: string;
  block: WorkspaceBlock;
  /** Paradev's `run`, for the project's Run action when the repo has no actions file. */
  run: string[];
}

/** Where each tool keeps it, in the order looked for. `.superset` is Paradev's name before its rename. */
export const PARADEV_FILES = [".paradev/config.json", ".superset/config.json"] as const;
export const CURSOR_FILE = ".cursor/worktrees.json";

const parse = (text: string | null | undefined): Record<string, unknown> | null => {
  if (!text) return null;
  try {
    const v = JSON.parse(text.replace(/^\uFEFF/, "")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** A list of command lines, or one line; undefined when the key isn't there, null when it is there and isn't one. */
const lines = (v: unknown): string[] | null | undefined => {
  if (v === undefined) return undefined;
  const arr = typeof v === "string" ? [v] : v;
  if (!Array.isArray(arr) || !arr.every((c) => typeof c === "string")) return null;
  return (arr as string[]).map((c) => c.trim()).filter(Boolean);
};

/** Paradev's local layer for one key: a list replaces, `{ before, after }` wraps. Undefined leaves the key as it was. */
function localKey(base: string[], v: unknown): string[] | null {
  if (v === undefined) return base;
  const list = lines(v);
  if (list) return list;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    const before = lines(o.before);
    const after = lines(o.after);
    if (before === null || after === null) return null;
    return [...(before ?? []), ...base, ...(after ?? [])];
  }
  return null;
}

/**
 * Paradev's setup from its files' text (docs.paradev.com/setup-teardown-scripts): `setup`, `teardown` and `run`, each a list of
 * commands. Per key, the per-computer file (~/.paradev/projects/<repo path>/config.json) wins over the repo's; then the repo's
 * `config.local.json` replaces a key (a list) or wraps it (`{ before, after }`). A key with no commands falls back to
 * `.paradev/<key>.sh` when the repo has one (`scripts`). Null when there is no setup or teardown, or a file is malformed.
 */
export function parseParadev(t: { config?: string | null; user?: string | null; local?: string | null; dir?: string; scripts?: string[] }): OtherSetup | null {
  const dir = t.dir ?? ".paradev";
  const config = t.config ? parse(t.config) : {};
  const user = t.user ? parse(t.user) : {};
  const local = t.local ? parse(t.local) : {};
  if (!config || !user || !local) return null;
  if (!t.config && !t.user && !t.local) return null;
  const key = (k: "setup" | "teardown" | "run"): string[] | null => {
    const mine = lines(user[k]);
    const repo = lines(config[k]);
    if (mine === null || repo === null) return null;
    let base = mine ?? repo ?? [];
    if (!base.length && (t.scripts ?? []).includes(`${k}.sh`)) base = [`bash ${dir}/${k}.sh`];
    return k === "run" ? base : localKey(base, local[k]);
  };
  const setup = key("setup");
  const teardown = key("teardown");
  const run = key("run");
  if (!setup || !teardown || !run) return null;
  if (!setup.length && !teardown.length) return null;
  const checked = parseWorkspaceBlock({ setup, teardown });
  if (!checked.block) return null;
  return { from: `${dir}/config.json`, block: checked.block, run: run.slice(0, 10) };
}

/** A script path Cursor's file names, as a command run from the copy's top: relative to `.cursor/`, never out of the repo. */
function scriptCommand(rel: string, windows: boolean): string | null {
  const p = rel.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!p || p.startsWith("/") || /^[A-Za-z]:/.test(p) || p.split("/").includes("..") || /["'`$\r\n]/.test(p)) return null;
  const at = `.cursor/${p}`;
  if (/\.ps1$/i.test(p)) return `powershell -NoProfile -ExecutionPolicy Bypass -File "${at}"`;
  if (/\.(cmd|bat)$/i.test(p)) return windows ? `"${at}"` : null;
  return `bash "${at}"`;
}

/**
 * Cursor's worktrees file (`.cursor/worktrees.json`): `setup-worktree-unix` (Mac and Linux) and `setup-worktree-windows` each win over
 * `setup-worktree` on their own systems. Each is a list of commands, or a script's path relative to `.cursor/`. Cursor has no teardown
 * or run. Null when nothing is set up, or the file is malformed.
 */
export function parseCursorWorktrees(text: string | null | undefined): OtherSetup | null {
  const o = parse(text);
  if (!o) return null;
  const read = (k: string, windows: boolean): string[] | null | undefined => {
    const v = o[k];
    if (v === undefined) return undefined;
    if (typeof v === "string") {
      const c = scriptCommand(v, windows);
      return c ? [c] : null;
    }
    return lines(v);
  };
  const any = read("setup-worktree", false);
  const anyWin = read("setup-worktree", true);
  const unix = read("setup-worktree-unix", false);
  const win = read("setup-worktree-windows", true);
  if (any === null || unix === null || win === null) return null;
  const forUnix = unix ?? any ?? [];
  const forWin = win ?? anyWin ?? [];
  if (!forUnix.length && !forWin.length) return null;
  // The same commands everywhere stay plain lines; otherwise each is kept for its own systems (commandsFor skips the rest).
  const same = forUnix.length === forWin.length && forUnix.every((c, i) => c === forWin[i]);
  const setup: SetupCommand[] = same ? forUnix : [...forUnix.map((c) => ({ mac: c, linux: c })), ...forWin.map((c) => ({ windows: c }))];
  const checked = parseWorkspaceBlock({ setup });
  if (!checked.block) return null;
  return { from: CURSOR_FILE, block: checked.block, run: [] };
}
