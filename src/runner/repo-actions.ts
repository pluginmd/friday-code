import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ACTIONS_PATH, parseActions } from "../project-actions.js";
import { rulesRoot } from "./repo-rules.js";
import { otherSetup } from "./workspaces.js";

/**
 * The project's shared actions file, `.friday/actions.json` (project-actions.ts), read and written on the computer the project is on.
 * Beside the rules file (repo-rules.ts) and by the same way in: a host method (actions.read, actions.write), because the session's own
 * repo route keeps every `.friday` out of an agent's reach (it is Friday's own state folder in a home folder), and this file is the
 * repo's, committed with it.
 *
 * Read from the checkout the folder is in when that has the file (a worktree an agent changed it in), else from the repo's main folder,
 * where a new one is made. Never through a link: a repo is somebody else's files, and `.friday/actions.json` pointing at a key file
 * would be shown on screen.
 */

const MAX = 100_000;
const SIDE = 200_000;

/** The nearest folder up from `cwd` that has a .git, a worktree's own checkout included. */
function checkoutOf(cwd: string): string | null {
  for (let d = path.resolve(cwd), prev = ""; d !== prev; prev = d, d = path.dirname(d)) if (existsSync(path.join(d, ".git"))) return d;
  return null;
}

/** The folder whose `.friday/actions.json` this is: the checkout's when it has one, else the repo's main folder; null in a home folder or none. */
function rootOf(cwd: string): string | null {
  const own = checkoutOf(cwd);
  if (own && existsSync(path.join(own, ACTIONS_PATH))) return own;
  return rulesRoot(cwd);
}

/** A file or folder that is a link: refused as a place for this file. */
async function linked(p: string): Promise<boolean> {
  return (await lstat(p).catch(() => null))?.isSymbolicLink() === true;
}

async function guarded(root: string): Promise<string> {
  const file = path.join(root, ACTIONS_PATH);
  if ((await linked(path.join(root, ".friday"))) || (await linked(file))) throw new Error("The actions file is a link. Friday only reads a real file there.");
  return file;
}

/** Text of a small file in the repo, or "" when it isn't there. */
const small = (p: string) => readFile(p, "utf8").then((t) => t.slice(0, SIDE), () => "");

export interface ActionsRead {
  /** Where it is, or would be made. Empty with no project folder. */
  file: string;
  /** Its text, or null when there is no file. */
  text: string | null;
  /** With no file: what the project has scripts to make one from (project-actions.ts detectActions's input). */
  raw?: { pkg: string; makefile: string; justfile: string; files: string[]; run?: { from: string; commands: string[] } };
}

export async function readActions(cwd: string): Promise<ActionsRead> {
  const root = rootOf(cwd);
  if (!root) return { file: "", text: null };
  const file = await guarded(root);
  const text = await readFile(file, "utf8").then((t) => t, () => null);
  if (text !== null) return { file, text: text.slice(0, MAX) };
  const files = ["pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock"].filter((f) => existsSync(path.join(root, f)));
  // Paradev's Run (other-setup.ts): offered as the first action of a new file.
  const other = await otherSetup(checkoutOf(cwd) ?? root, root).catch(() => null);
  const run = other?.run.length ? { run: { from: other.from, commands: other.run } } : {};
  return { file, text: null, raw: { pkg: await small(path.join(root, "package.json")), makefile: await small(path.join(root, "Makefile")), justfile: await small(path.join(root, "justfile")), files, ...run } };
}

/** One change at a time per file. */
const queues = new Map<string, Promise<unknown>>();

/** Writes the file's text; refused when it isn't JSON with an actions list, so a save can't leave the team a file nothing reads. */
export function writeActions(cwd: string, text: unknown): Promise<{ file: string }> {
  if (typeof text !== "string") return Promise.reject(new Error("Send the file's text."));
  if (text.length > MAX) return Promise.reject(new Error(`That's ${text.length} characters; the file is at most ${MAX}.`));
  const broken = parseActions(text).problems.find((p) => p.where === "The file" && p.level === "error");
  if (broken) return Promise.reject(new Error(broken.message));
  const root = rootOf(cwd);
  if (!root) return Promise.reject(new Error("Actions are kept in a project's folder. Open one first."));
  const run = async () => {
    const file = await guarded(root);
    await mkdir(path.dirname(file), { recursive: true });
    // Looked at again after the folder exists: a link made in between is refused too.
    await guarded(root);
    await writeFile(file, text.endsWith("\n") ? text : `${text}\n`, "utf8");
    return { file };
  };
  const key = path.join(root, ACTIONS_PATH);
  const p = (queues.get(key) ?? Promise.resolve()).then(run, run);
  queues.set(key, p.catch(() => {}));
  return p;
}
