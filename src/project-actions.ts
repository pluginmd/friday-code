import { targetsOf } from "./repo-ways.js";
import { parseWorkspaceBlock, type WorkspaceBlock } from "./workspace-model.js";

/**
 * A project's shared actions: `.friday/actions.json`, committed with the repo, so everyone who opens it in Friday has the same
 * short list of buttons (Arun's brief, 2026-12-13). The idea, not the code, is from T3 Code's project scripts file (MIT).
 *
 *   { "version": 1, "actions": [ { "name": "Test", "command": "npm test", "icon": "flask" } ] }
 *
 * Each action: `name`, `command` (one line), and optionally `id` (a short name, made from the name), `icon`, `shortcut` (an id a
 * key can be bound to), `when` ("always", or "running" for while the session has a run going) and `scope` ("worktree", the copy
 * the session works in, or "repo", the project's own folder).
 *
 * Pure on purpose: the page reads and writes the file (client/project-actions.tsx), this checks it, says what is wrong in plain
 * words, and turns a repo's scripts into a first file. Nothing here runs a command or touches a disk. A command only ever runs
 * because a person pressed its button.
 */

/** Where the file is, from the project's root. */
export const ACTIONS_PATH = ".friday/actions.json";
export const ACTIONS_VERSION = 1;
/** Most actions a file may list, and the longest name and command: a row of buttons, not a build system. */
export const MAX_ACTIONS = 24;
export const MAX_NAME = 40;
export const MAX_COMMAND = 2000;

/** The icons an action may name (the app's own marks). Anything else is ignored with a note, and the terminal mark is used. */
export const ACTION_ICONS = ["terminal", "play", "stop", "flask", "wrench", "rocket", "zap", "code", "server", "globe", "trash", "refresh", "check", "box", "download", "bulb", "gear", "book", "shield", "sliders"] as const;
export type ActionIcon = (typeof ACTION_ICONS)[number];
export type ActionWhen = "always" | "running";
export type ActionScope = "worktree" | "repo";

export interface ProjectAction {
  id: string;
  name: string;
  command: string;
  icon: ActionIcon;
  shortcut?: string;
  when: ActionWhen;
  scope: ActionScope;
}

export interface Problem {
  /** "The file", or "Action 2 (Test)": where, as a person counts. */
  where: string;
  message: string;
  /** An error skips the action (or the file); a warning keeps it and says what was ignored. */
  level: "error" | "warning";
}

export interface ActionsFile {
  actions: ProjectAction[];
  problems: Problem[];
  /** How a new workspace of this repo is set up and torn down (spec 32 section 4.1): absent when the file has no block, or a bad one. */
  workspace?: WorkspaceBlock;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

const KEYS = new Set(["id", "name", "command", "icon", "shortcut", "when", "scope"]);
const WHENS: readonly ActionWhen[] = ["always", "running"];
const SCOPES: readonly ActionScope[] = ["worktree", "repo"];

/** Where a JSON syntax error is, as a person counts it ("line 3"), from the position the parser gave. */
function whereIn(text: string, message: string): string {
  const m = /position (\d+)/.exec(message);
  if (!m) return "";
  const at = Math.min(Number(m[1]), text.length);
  const before = text.slice(0, at);
  const line = before.split("\n").length;
  return ` (near line ${line})`;
}

/**
 * The file's text as actions and what is wrong with it. A file that doesn't parse, or has no `actions` list, gives no actions and
 * one error; otherwise each action is checked on its own, so one bad entry doesn't take the rest of the row with it.
 */
export function parseActions(text: string): ActionsFile {
  const problems: Problem[] = [];
  const bad = (where: string, message: string): ActionsFile => ({ actions: [], problems: [...problems, { where, message, level: "error" }] });
  const src = text.replace(/^﻿/, "");
  if (!src.trim()) return bad("The file", "It is empty. Add an \"actions\" list, or create it again from this project's scripts.");
  let raw: unknown;
  try {
    raw = JSON.parse(src);
  } catch (e) {
    return bad("The file", `It isn't valid JSON${whereIn(src, (e as Error).message)}. Check for a missing comma, quote or bracket.`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("The file", "It should be an object like { \"version\": 1, \"actions\": [ ... ] }.");
  const file = raw as Record<string, unknown>;
  if (file.version !== undefined && file.version !== ACTIONS_VERSION) problems.push({ where: "The file", message: `It says version ${JSON.stringify(file.version)}; this Friday reads version ${ACTIONS_VERSION}. Reading it anyway.`, level: "warning" });
  // The workspace block is checked on its own: a bad one is skipped with its message, and the buttons still load.
  const ws = parseWorkspaceBlock(file.workspace);
  problems.push(...ws.problems);
  const withWs = ws.block ? { workspace: ws.block } : {};
  if (file.actions === undefined && ws.block) return { actions: [], problems, ...withWs };
  if (!Array.isArray(file.actions)) return { ...bad("The file", "It has no \"actions\" list. Each action needs a name and a command."), ...withWs };
  const actions: ProjectAction[] = [];
  const ids = new Set<string>();
  let capped = false;
  file.actions.forEach((item, i) => {
    const label = (name?: string) => `Action ${i + 1}${name ? ` (${name})` : ""}`;
    const o = item as Record<string, unknown>;
    if (actions.length >= MAX_ACTIONS) {
      if (!capped) problems.push({ where: "The file", message: `It lists more than ${MAX_ACTIONS} actions; the rest are left out.`, level: "warning" });
      capped = true;
      return;
    }
    if (!o || typeof o !== "object" || Array.isArray(o)) return void problems.push({ where: label(), message: "It should be an object with a name and a command.", level: "error" });
    const name = typeof o.name === "string" ? o.name.trim() : "";
    const w = label(name || undefined);
    if (!name) return void problems.push({ where: w, message: "It has no name.", level: "error" });
    if (name.length > MAX_NAME) return void problems.push({ where: w, message: `The name is longer than ${MAX_NAME} characters.`, level: "error" });
    const command = typeof o.command === "string" ? o.command.trim() : "";
    if (!command) return void problems.push({ where: w, message: "It has no command.", level: "error" });
    if (/[\r\n]/.test(command)) return void problems.push({ where: w, message: "The command should be one line. Join steps with && instead.", level: "error" });
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/.test(command)) return void problems.push({ where: w, message: "The command has a hidden or control character in it.", level: "error" });
    if (command.length > MAX_COMMAND) return void problems.push({ where: w, message: `The command is longer than ${MAX_COMMAND} characters.`, level: "error" });
    const id = typeof o.id === "string" && o.id.trim() ? slug(o.id) : slug(name);
    if (!id) return void problems.push({ where: w, message: "Its id has no letters or numbers. Give it a name with some.", level: "error" });
    if (ids.has(id)) return void problems.push({ where: w, message: `Another action already uses the id "${id}". Give one of them an id.`, level: "error" });
    for (const k of Object.keys(o)) if (!KEYS.has(k)) problems.push({ where: w, message: `"${k}" isn't something an action has. Ignored.`, level: "warning" });
    let icon: ActionIcon = "terminal";
    if (o.icon !== undefined) {
      if (typeof o.icon === "string" && (ACTION_ICONS as readonly string[]).includes(o.icon)) icon = o.icon as ActionIcon;
      else problems.push({ where: w, message: `There is no icon "${String(o.icon)}". Using the terminal one. Try: ${ACTION_ICONS.slice(0, 8).join(", ")}.`, level: "warning" });
    }
    let when: ActionWhen = "always";
    if (o.when !== undefined) {
      if (typeof o.when === "string" && (WHENS as readonly string[]).includes(o.when)) when = o.when as ActionWhen;
      else problems.push({ where: w, message: `"when" should be "always" or "running", not ${JSON.stringify(o.when)}. Using "always".`, level: "warning" });
    }
    let scope: ActionScope = "worktree";
    if (o.scope !== undefined) {
      if (typeof o.scope === "string" && (SCOPES as readonly string[]).includes(o.scope)) scope = o.scope as ActionScope;
      else problems.push({ where: w, message: `"scope" should be "worktree" or "repo", not ${JSON.stringify(o.scope)}. Using "worktree".`, level: "warning" });
    }
    let shortcut: string | undefined;
    if (o.shortcut !== undefined) {
      if (typeof o.shortcut === "string" && /^[a-z][a-z0-9._-]{0,40}$/.test(o.shortcut)) shortcut = o.shortcut;
      else problems.push({ where: w, message: `The shortcut id should be lowercase letters, numbers, dots and dashes. Ignored.`, level: "warning" });
    }
    ids.add(id);
    actions.push({ id, name, command, icon, ...(shortcut ? { shortcut } : {}), when, scope });
  });
  return { actions, problems, ...withWs };
}

/** What shows now: an action that waits for a run is there only while one is going. */
export const visibleActions = (actions: ProjectAction[], running: boolean): ProjectAction[] => actions.filter((a) => a.when === "always" || running);

/** The folders an action may run in, as the session has them: the copy it works in, and the project's own. */
export interface Where {
  /** The session's folder (a worktree's own, or the project's when it works in it directly). */
  cwd: string;
  /** The project's own folder, when the session works in a copy of it. */
  home?: string;
}

/**
 * The line to run for an action. A "worktree" action runs where the terminal already is; a "repo" action first goes to the
 * project's own folder (when that isn't where it already is). `windows` joins with `;` (PowerShell has no `&&` before 7) and quotes
 * the path its way.
 */
export function runLine(a: Pick<ProjectAction, "command" | "scope">, at: Where, windows = false): string {
  const target = a.scope === "repo" && at.home && at.home !== at.cwd ? at.home : "";
  if (!target) return a.command;
  if (windows) return `cd "${target.replace(/"/g, "")}"; ${a.command}`;
  return `cd '${target.replace(/'/g, `'\\''`)}' && ${a.command}`;
}

/** Scripts a package.json has that are steps npm runs by itself, not something a person presses. */
const LIFECYCLE = /^(pre|post)|^(install|prepare|prepublish|prepublishOnly|prepack|postpack|publish|version|uninstall|dependencies)$/;
const ICON_FOR: [RegExp, ActionIcon][] = [
  [/^(dev|start|serve|watch|run)(:|$)/, "play"],
  [/test|spec|e2e/, "flask"],
  [/build|compile|bundle|package/, "wrench"],
  [/lint|check|verify/, "check"],
  [/type|tsc/, "code"],
  [/format|fmt|prettier/, "sliders"],
  [/clean|reset|purge/, "trash"],
  [/deploy|release|publish/, "rocket"],
  [/docker|compose|container/, "box"],
  [/install|setup|bootstrap|deps|sync/, "download"],
  [/db|migrate|seed|server/, "server"],
];
const iconFor = (name: string): ActionIcon => ICON_FOR.find(([re]) => re.test(name))?.[1] ?? "terminal";
/** The usual order of what a person presses first. */
const FIRST = ["dev", "start", "test", "build", "lint", "typecheck", "type-check", "check", "format"];
const MAX_DETECTED = 10;

const title = (name: string) => {
  const t = name.replace(/[:_-]+/g, " ").trim();
  return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, MAX_NAME);
};

export interface Detected {
  /** Where each was found ("package.json", "Makefile"), for the checklist's small line. */
  from: string;
  action: ProjectAction;
}

/**
 * Actions a repo already has the means for, from its package.json scripts, Makefile targets and justfile recipes: the first file's
 * checklist. Nothing is run to find them; the files are only read. The package manager is the one its lock file names.
 */
export function detectActions(raw: { pkg?: string | null; makefile?: string; justfile?: string; files?: string[]; run?: { from: string; commands: string[] } }): Detected[] {
  const out: Detected[] = [];
  const used = new Set<string>();
  const add = (from: string, name: string, command: string, when: ActionWhen = "always") => {
    const id = slug(from === "package.json" ? name : `${from === "Makefile" ? "make" : "just"}-${name}`);
    if (!id || used.has(id) || out.length >= MAX_DETECTED) return;
    used.add(id);
    out.push({ from, action: { id, name: title(name), command, icon: iconFor(name), when, scope: "worktree" } });
  };
  // Another tool's Run (Paradev's `run` list, other-setup.ts): the first action, its commands one after another.
  const theirs = (raw.run?.commands ?? []).filter((c) => c && !/[\r\n]/.test(c));
  if (theirs.length && theirs.join(" && ").length <= MAX_COMMAND) {
    used.add("run");
    out.push({ from: raw.run!.from, action: { id: "run", name: "Run", command: theirs.join(" && "), icon: "play", when: "always", scope: "worktree" } });
  }
  const files = new Set((raw.files ?? []).map((f) => f.toLowerCase()));
  let scripts: Record<string, unknown> = {};
  try {
    scripts = (JSON.parse(raw.pkg ?? "") as { scripts?: Record<string, unknown> }).scripts ?? {};
  } catch {
    // Not JSON: no scripts.
  }
  const run = (name: string) => {
    const pnpm = files.has("pnpm-lock.yaml");
    const yarn = files.has("yarn.lock");
    const bun = files.has("bun.lockb") || files.has("bun.lock");
    return pnpm ? (name === "test" ? "pnpm test" : `pnpm run ${name}`) : yarn ? `yarn ${name}` : bun ? `bun run ${name}` : name === "test" ? "npm test" : `npm run ${name}`;
  };
  const names = Object.keys(scripts).filter((n) => typeof scripts[n] === "string" && !LIFECYCLE.test(n) && !/no test specified/.test(scripts[n] as string) && /^[\w:.-]+$/.test(n));
  const ordered = [...FIRST.filter((n) => names.includes(n)), ...names.filter((n) => !FIRST.includes(n))];
  for (const n of ordered) add("package.json", n, run(n));
  for (const t of targetsOf(raw.makefile).filter((t) => !/^(all|default|\.PHONY)$/.test(t))) add("Makefile", t, `make ${t}`);
  for (const t of targetsOf(raw.justfile).filter((t) => t !== "default")) add("justfile", t, `just ${t}`);
  return out;
}

/** The file's text for these actions: two-space JSON, one action to a block, ending on a newline. */
export function actionsFileText(actions: ProjectAction[], workspace?: WorkspaceBlock): string {
  const clean = actions.map((a) => ({ id: a.id, name: a.name, command: a.command, icon: a.icon, ...(a.shortcut ? { shortcut: a.shortcut } : {}), when: a.when, scope: a.scope }));
  return `${JSON.stringify({ version: ACTIONS_VERSION, ...(workspace ? { workspace } : {}), actions: clean }, null, 2)}\n`;
}
