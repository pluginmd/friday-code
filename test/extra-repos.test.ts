// Extra repos everywhere (Arun, 2026-12-18): a thread's other repos are checkpointed with its own folder and put back with it by an
// undo (and Redo), a linked thread is given copies of its own from the originals, and a move says which repos came with it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

let dir = "";
before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "friday-extra-repos-"));
  process.env.FRIDAY_DIR_COPIES = path.join(dir, "dir-copies.json");
  process.env.FRIDAY_WORKTREES = path.join(dir, "worktrees");
  // Each other repo's copy is a workspace with a record, ports and a park record of its own: all kept in the test's own folder.
  process.env.FRIDAY_STATE_DIR = path.join(dir, "state");
  process.env.FRIDAY_WORKSPACES = path.join(dir, "state", "workspaces.json");
  process.env.FRIDAY_STACKS = path.join(dir, "state", "stacks.json");
  process.env.FRIDAY_HOME = path.join(dir, "home");
});
after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));

const repo = async (name: string) => {
  const d = path.join(dir, name);
  await mkdir(d, { recursive: true });
  await writeFile(path.join(d, "README.md"), `# ${name}\n`);
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: d, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-qm", "start");
  return d;
};

test("an undo puts back every repo the thread works in, and Redo changes them all again", async () => {
  const { checkpoint, checkpointCompanions, companionsOf, restore, restoreCompanions } = await import("../src/runner/git.js");
  const web = await repo("web");
  const api = await repo("api");
  const notes = path.join(dir, "notes");
  await mkdir(notes);
  const start = (await checkpoint(web, "run"))!;
  const took = await checkpointCompanions(web, start, [api, notes], "run");
  assert.deepEqual(Object.keys(took), [api], "a repository of its own is checkpointed; a plain folder isn't");
  assert.deepEqual(await companionsOf(web, start), took, "kept with the checkpoint, found again from it");

  // The run changes both repos.
  await writeFile(path.join(web, "README.md"), "# web changed\n");
  await writeFile(path.join(api, "README.md"), "# api changed\n");
  await writeFile(path.join(api, "new.ts"), "export {}\n");
  const end = (await checkpoint(web, "run end"))!;
  await checkpointCompanions(web, end, [api], "run end");

  // Undo: web's own restore, then the others with it.
  const r = await restore(web, start, end);
  const more = await restoreCompanions(web, start, end, r.undo, r.after);
  assert.equal(await readFile(path.join(web, "README.md"), "utf8"), "# web\n");
  assert.equal(await readFile(path.join(api, "README.md"), "utf8"), "# api\n", "api goes back with web");
  await assert.rejects(readFile(path.join(api, "new.ts")), "what the run made in api is removed");
  assert.deepEqual(more.missed, []);
  assert.equal(more.repos, 1);
  assert.equal(more.restored + more.removed, 2);

  // Redo: the undo's own checkpoint, which carries api's too.
  const back = await restore(web, r.undo, r.after ?? undefined);
  await restoreCompanions(web, r.undo, r.after ?? undefined, back.undo, back.after);
  assert.equal(await readFile(path.join(api, "README.md"), "utf8"), "# api changed\n", "Redo changes api again too");
  assert.equal(await readFile(path.join(web, "README.md"), "utf8"), "# web changed\n");
});

test("a repo that can't be put back is named, and the others still go back", async () => {
  const { checkpoint, checkpointCompanions, restore, restoreCompanions } = await import("../src/runner/git.js");
  const web = await repo("web2");
  const api = await repo("api2");
  const start = (await checkpoint(web, "run"))!;
  await checkpointCompanions(web, start, [api], "run");
  await writeFile(path.join(web, "README.md"), "# web changed\n");
  await rm(api, { recursive: true, force: true });
  const r = await restore(web, start);
  const more = await restoreCompanions(web, start, undefined, r.undo, r.after);
  assert.deepEqual(more.missed, ["api2"]);
  assert.equal(await readFile(path.join(web, "README.md"), "utf8"), "# web2\n");
});

test("a linked thread is given the originals of its parent's copies", async () => {
  const { dirsInCopies, originalsOf } = await import("../src/runner/dir-copies.js");
  const api = await repo("api3");
  const lane = path.join(dir, "worktrees", "web-22222222");
  const [copy] = await dirsInCopies(lane, [api], "friday/parent");
  assert.notEqual(copy, api);
  assert.deepEqual(await originalsOf([copy!, "/elsewhere"]), [api, "/elsewhere"]);
});

test("the agent told of a move hears where each other repo now is", async () => {
  const { moveTask } = await import("../src/continue-on.js");
  const t = moveTask({ fromName: "laptop", toName: "build-box", branch: "friday/x", changed: 1, unpushed: 0, working: false, brief: "", resumed: true, repos: [{ name: "api", path: "/w/api-1", changed: 2 }] });
  assert.match(t, /api at \/w\/api-1/);
});
