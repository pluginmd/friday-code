import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { branchHere, markMadeHere, parkedLane, repoInfo, restoreLane } from "./git.js";
import { makeWorkspace, patchWorkspace, workspaceAt } from "./workspaces.js";

/**
 * A thread in a copy of its own works in a copy of each other repository too (Arun, 2026-12-17: "look at adding / improving multi
 * repo support"). The other repos were edited where they stand, their own checkout switched onto the thread's branch, so two
 * threads in their own copies of web both wrote the same api, and a third thread's start moved api's checkout from under a person
 * working in it. Now each gets a worktree on the thread's branch beside the thread's own copy, and its work lands there to be
 * committed and shipped with the rest.
 *
 * Kept on this computer by the thread's copy, so the lane started again (a restart, a new model) finds the same copies: the list
 * of folders kept for the main folder (extra-dirs.ts) still names the originals, the default for every thread started there.
 */

type Copies = Record<string, Record<string, string>>;
const file = () => process.env.FRIDAY_DIR_COPIES ?? path.join(homedir(), ".friday", "dir-copies.json");
const isDir = (p: string) => stat(p).then((s) => s.isDirectory(), () => false);

async function readAll(): Promise<Copies> {
  try {
    const all = JSON.parse(await readFile(file(), "utf8")) as Copies | null;
    return all && typeof all === "object" ? all : {};
  } catch {
    return {};
  }
}

let writing: Promise<void> = Promise.resolve();
function save(update: (all: Copies) => void): Promise<void> {
  writing = writing.then(async () => {
    const all = await readAll();
    update(all);
    await mkdir(path.dirname(file()), { recursive: true });
    await writeFile(file(), JSON.stringify(all, null, 2));
  }, () => undefined);
  return writing;
}

/** The repository a copy was made of, for a folder that is one of this lane's copies; the folder itself otherwise. */
export async function originalOf(lane: string, dir: string): Promise<string> {
  const mine = (await readAll())[path.resolve(lane)] ?? {};
  const hit = Object.entries(mine).find(([, copy]) => path.resolve(copy) === path.resolve(dir));
  return hit ? hit[0] : dir;
}

/**
 * The folders a lane in its copy `lane` (on `branch`) works in beside its own: each git repository among `dirs` as a copy of its
 * own on that branch, made now or kept from before; a folder that isn't a repository, or one a copy couldn't be made of, as it is.
 * `carry` brings each one's uncommitted work into its copy, as the thread's own copy carried its folder's.
 */
export async function dirsInCopies(lane: string, dirs: string[], branch: string, o: { carry?: boolean; log?: (line: string) => void; local?: boolean } = {}): Promise<string[]> {
  if (!dirs.length || !branch) return dirs;
  const key = path.resolve(lane);
  const kept = (await readAll())[key] ?? {};
  const out: string[] = [];
  const made: Record<string, string> = {};
  for (const dir of dirs) {
    const had = kept[dir];
    if (had && (await isDir(had))) {
      out.push(had);
      made[dir] = had;
      continue;
    }
    // Parked or removed with the thread's own copy (workspaces.ts): made again where it was, its saved work put back (git.ts).
    if (had) {
      const parked = !!(await parkedLane(had).catch(() => null));
      const back = await restoreLane(had, dir, branch).catch(() => null);
      if (back) {
        if (workspaceAt(back)) patchWorkspace(back, { state: "ready" });
        out.push(back);
        made[dir] = back;
        o.log?.(`brought back the ${parked ? "parked" : "removed"} copy of ${dir} at ${back}`);
        continue;
      }
    }
    const repo = await repoInfo(dir).catch(() => null);
    if (!repo) {
      out.push(dir);
      continue;
    }
    try {
      // The branch is there already (a copy put away, or the thread's branch pushed and fetched): checked out, not made again.
      const on = (await branchHere(dir, branch)) ? { branch } : { branch, base: "HEAD" };
      // Made as the thread's own copy is (workspaces.ts makeWorkspace): a record named for the repo, its ports, its dependencies,
      // and its own setup behind its own "Allow on this computer", run once the lane is there (Runner.watchWorkspace).
      const { made: w } = await makeWorkspace({ cwd: dir, name: path.basename(dir), carry: "base" in on ? !!o.carry : false, on });
      if (o.local) await markMadeHere(w.path).catch(() => undefined);
      out.push(w.path);
      made[dir] = w.path;
      o.log?.(`made a copy of ${dir} on ${branch} at ${w.path}`);
    } catch (e) {
      // Checked out in another folder already, say: worked in where it stands, as before, and said.
      o.log?.(`couldn't make a copy of ${dir} on ${branch} (${(e as Error).message.split("\n")[0]}), so it is worked in where it stands`);
      out.push(dir);
    }
  }
  await save((all) => {
    if (Object.keys(made).length) all[key] = made;
    else delete all[key];
  }).catch(() => undefined);
  return out;
}

/**
 * The repositories these folders are copies of, for any of them that is a copy one of this computer's lanes works in; the folder
 * itself otherwise. A linked thread is given the other repos its parent works in, which are the parent's copies: it makes copies
 * of its own from the originals, as the parent did, rather than working in the parent's.
 */
export async function originalsOf(dirs: readonly string[]): Promise<string[]> {
  const all = Object.values(await readAll());
  return dirs.map((d) => {
    for (const mine of all) {
      const hit = Object.entries(mine).find(([, copy]) => path.resolve(copy) === path.resolve(d));
      if (hit) return hit[0];
    }
    return d;
  });
}

/** The copies of other repos a thread's copy `top` (or a lane in a folder inside it) works in beside its own. */
export async function copiesOf(top: string): Promise<string[]> {
  const at = path.resolve(top);
  const out: string[] = [];
  for (const [lane, mine] of Object.entries(await readAll())) if (lane === at || lane.startsWith(at + path.sep)) out.push(...Object.values(mine));
  return [...new Set(out)].filter((d) => path.resolve(d) !== at);
}
