// A thread in its own copy works in a copy of each other repo, on its branch (2026-12-17 multi-repo pass): made once, found again on
// a restart, the person's own checkout left where it was; a folder that isn't a repository is worked in as it is.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

let dir = "";
before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "friday-dir-copies-"));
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
  return { d, git };
};

test("each other repo gets a copy on the thread's branch, found again after a restart", async () => {
  const { dirsInCopies, originalOf } = await import("../src/runner/dir-copies.js");
  const api = await repo("api");
  const notes = path.join(dir, "notes");
  await mkdir(notes);
  const lane = path.join(dir, "worktrees", "web-11111111");
  const first = await dirsInCopies(lane, [api.d, notes], "friday/discounts");
  assert.notEqual(first[0], api.d);
  assert.equal(first[1], notes, "not a repository: as it is");
  assert.equal(execFileSync("git", ["branch", "--show-current"], { cwd: first[0]!, encoding: "utf8" }).trim(), "friday/discounts");
  assert.equal(api.git("branch", "--show-current"), "main", "the person's checkout stays where it was");
  const again = await dirsInCopies(lane, [api.d, notes], "friday/discounts");
  assert.deepEqual(again, first, "the same copy after a restart");
  assert.equal(await originalOf(lane, first[0]!), api.d);
  assert.equal(await originalOf(lane, notes), notes);
});

// Every repo in a thread is a full copy (2026-12-18): made as the thread's own is, with a record named for the repo, ports, and its
// own setup behind its own approval; parked and removed with the thread's own copy, its uncommitted work saved and brought back.
test("each other repo's copy is a workspace of its own: record, ports, its own setup and approval", async () => {
  const { dirsInCopies } = await import("../src/runner/dir-copies.js");
  const { workspaceAt, workspaceAct } = await import("../src/runner/workspaces.js");
  const { readFileSync } = await import("node:fs");
  const api = await repo("api-setup");
  await mkdir(path.join(api.d, ".friday"), { recursive: true });
  await writeFile(path.join(api.d, ".friday", "actions.json"), JSON.stringify({ workspace: { setup: ["echo $FRIDAY_WORKSPACE_NAME:$PORT > setup-ran.txt"] } }));
  api.git("add", ".");
  api.git("commit", "-qm", "setup");
  const lane = path.join(dir, "worktrees", "web-22222222");
  const [copy] = await dirsInCopies(lane, [api.d], "friday/setup");
  const ws = workspaceAt(copy!);
  assert.ok(ws, "a record of its own");
  assert.equal(ws.name, "api-setup", "named by its repo");
  const { realpathSync } = await import("node:fs");
  assert.equal(realpathSync.native(ws.repo), realpathSync.native(api.d));
  assert.ok(ws.ports && ws.ports[1] > ws.ports[0], "ports of its own");
  assert.equal(ws.setup?.state, "approval", "its own setup waits for its own approval");
  const done = await workspaceAct(copy!, "approve");
  assert.equal(done?.setup?.state, "done");
  assert.equal(readFileSync(path.join(copy!, "setup-ran.txt"), "utf8").trim(), `api-setup:${ws.ports![0]}`);
});

test("parked and removed with the thread's own copy, and brought back where they were with their uncommitted work", async () => {
  const { dirsInCopies, copiesOf } = await import("../src/runner/dir-copies.js");
  const { makeWorkspace, workspaceAt } = await import("../src/runner/workspaces.js");
  const { dropWorktree, parkLane, parkedLane } = await import("../src/runner/git.js");
  const { existsSync, readFileSync } = await import("node:fs");
  const web = await repo("web");
  const api = await repo("api-park");
  const { made } = await makeWorkspace({ cwd: web.d, name: "Claude Code", title: "Together" });
  const [copy] = await dirsInCopies(made.path, [api.d], made.branch);
  assert.deepEqual(await copiesOf(made.path), [copy]);
  await writeFile(path.join(copy!, "README.md"), "# changed\n");
  await writeFile(path.join(copy!, "new.txt"), "new\n");
  // Parked: the thread's copy and the other repo's go together, the other's work saved on a ref.
  assert.equal(await parkLane(made.path), "parked");
  assert.ok(!existsSync(made.path) && !existsSync(copy!), "both folders put away");
  assert.ok((await parkedLane(copy!))?.saved, "its work saved");
  assert.equal(workspaceAt(copy!)?.state, "parked");
  // The thread starts again: the other repo's copy comes back at the same path, its work as it was.
  const { restoreLane } = await import("../src/runner/git.js");
  assert.equal(await restoreLane(made.path), made.path);
  const [back] = await dirsInCopies(made.path, [api.d], made.branch);
  assert.equal(back, copy);
  assert.equal(readFileSync(path.join(copy!, "README.md"), "utf8"), "# changed\n");
  assert.equal(readFileSync(path.join(copy!, "new.txt"), "utf8"), "new\n");
  assert.equal(workspaceAt(copy!)?.state, "ready");
  // Removed with it: gone too, its work saved, and back again when the thread is.
  assert.ok(await dropWorktree(made.path, true));
  assert.ok(!existsSync(copy!));
  assert.equal(workspaceAt(copy!)?.state, "gone");
  const [again] = await dirsInCopies(made.path, [api.d], made.branch);
  assert.equal(again, copy);
  assert.equal(readFileSync(path.join(copy!, "new.txt"), "utf8"), "new\n");
});
