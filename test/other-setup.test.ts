// Setup written for other tools (2026-12-18): Paradev's .paradev/config.json (with its per-computer file and config.local.json) and
// Cursor's .cursor/worktrees.json, read when a repo has no workspace block of Friday's own, behind the same approval, named by file.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const scratch = realpathSync.native(await mkdtemp(path.join(tmpdir(), "friday-other-setup-")));
process.env.HOME = path.join(scratch, "home");
process.env.USERPROFILE = process.env.HOME;
process.env.FRIDAY_WORKTREES = path.join(scratch, "worktrees");
process.env.FRIDAY_STATE_DIR = path.join(scratch, "state");
process.env.FRIDAY_WORKSPACES = path.join(scratch, "state", "workspaces.json");
process.env.FRIDAY_STACKS = path.join(scratch, "state", "stacks.json");

const { parseCursorWorktrees, parseParadev } = await import("../src/other-setup.js");
const { commandsFor, workspaceVars, cleanWorkspace, workspaceLine } = await import("../src/workspace-model.js");
const { detectActions } = await import("../src/project-actions.js");
const { makeWorkspace, setupBlock, workspaceAct, teardown } = await import("../src/runner/workspaces.js");
const { dropWorktree } = await import("../src/runner/git.js");

test.after(() => rm(scratch, { recursive: true, force: true }));

// As in Paradev's docs.
const PARADEV = JSON.stringify({ setup: ["bun install", 'cp "$SUPERSET_ROOT_PATH/.env" .env'], teardown: ["docker-compose down"], run: ["./.paradev/run.sh"] }, null, 2);

test("Paradev: setup, teardown and run as lists; named by its file", () => {
  const p = parseParadev({ config: PARADEV });
  assert.ok(p);
  assert.equal(p.from, ".paradev/config.json");
  assert.deepEqual(p.block.setup, ["bun install", 'cp "$SUPERSET_ROOT_PATH/.env" .env']);
  assert.deepEqual(p.block.teardown, ["docker-compose down"]);
  assert.deepEqual(p.run, ["./.paradev/run.sh"]);
  // Its older home before the rename.
  assert.equal(parseParadev({ config: PARADEV, dir: ".superset" })?.from, ".superset/config.json");
  // A single line is a list of one.
  assert.deepEqual(parseParadev({ config: '{ "setup": "npm ci" }' })?.block.setup, ["npm ci"]);
});

test("Paradev: the per-computer file wins per key; config.local.json replaces a key or wraps it before and after", () => {
  const user = JSON.stringify({ setup: ["pnpm install"] });
  const both = parseParadev({ config: PARADEV, user });
  assert.deepEqual(both?.block.setup, ["pnpm install"], "the per-computer file's setup");
  assert.deepEqual(both?.block.teardown, ["docker-compose down"], "a key it doesn't say falls through to the repo's");
  const wrapped = parseParadev({ config: PARADEV, local: JSON.stringify({ setup: { before: ["echo pre"], after: ["./.paradev/mine.sh"] }, teardown: { after: ["./.paradev/clean.sh"] } }) });
  assert.deepEqual(wrapped?.block.setup, ["echo pre", "bun install", 'cp "$SUPERSET_ROOT_PATH/.env" .env', "./.paradev/mine.sh"]);
  assert.deepEqual(wrapped?.block.teardown, ["docker-compose down", "./.paradev/clean.sh"]);
  const replaced = parseParadev({ config: PARADEV, local: JSON.stringify({ setup: ["make dev-setup"] }) });
  assert.deepEqual(replaced?.block.setup, ["make dev-setup"]);
  // Only a local file (the team commits none): still a setup.
  assert.deepEqual(parseParadev({ local: JSON.stringify({ setup: ["echo solo"] }) })?.block.setup, ["echo solo"]);
});

test("Paradev: a key with no commands runs its .paradev/<key>.sh when the repo has one", () => {
  const p = parseParadev({ config: '{ "teardown": [] }', scripts: ["setup.sh", "teardown.sh"] });
  assert.deepEqual(p?.block.setup, ["bash .paradev/setup.sh"]);
  assert.deepEqual(p?.block.teardown, ["bash .paradev/teardown.sh"]);
});

test("Paradev: a malformed file gives nothing, never half a setup", () => {
  for (const bad of ['{ "setup": ["npm ci", ', "[]", '"setup"', '{ "setup": [1, 2] }', '{ "setup": { "before": "x" } }', '{ "setup": ["a\\nb"] }', `{ "setup": ${JSON.stringify(Array.from({ length: 11 }, (_, i) => `echo ${i}`))} }`, '{ "setup": ["echo \\u0007"] }', "{}", '{ "run": ["bun dev"] }'])
    assert.equal(parseParadev({ config: bad }), null, bad);
  assert.equal(parseParadev({ config: PARADEV, local: "{ not json" }), null, "a broken local file too");
  assert.equal(parseParadev({ config: PARADEV, local: '{ "setup": { "before": [3] } }' }), null);
  assert.equal(parseParadev({}), null);
});

test("Cursor: setup-worktree lists, the OS keys winning on their own systems, script paths relative to .cursor/", () => {
  const plain = parseCursorWorktrees(JSON.stringify({ "setup-worktree": ["npm ci", "cp $ROOT_WORKTREE_PATH/.env .env"] }));
  assert.equal(plain?.from, ".cursor/worktrees.json");
  assert.deepEqual(commandsFor(plain!.block.setup, "darwin"), ["npm ci", "cp $ROOT_WORKTREE_PATH/.env .env"]);
  assert.deepEqual(commandsFor(plain!.block.setup, "win32"), ["npm ci", "cp $ROOT_WORKTREE_PATH/.env .env"]);
  assert.deepEqual(plain!.block.teardown, [], "Cursor has no teardown");
  const per = parseCursorWorktrees(JSON.stringify({ "setup-worktree": ["echo generic"], "setup-worktree-unix": "setup-worktree-unix.sh", "setup-worktree-windows": "setup-worktree-windows.ps1" }));
  assert.deepEqual(commandsFor(per!.block.setup, "darwin"), ['bash ".cursor/setup-worktree-unix.sh"']);
  assert.deepEqual(commandsFor(per!.block.setup, "linux"), ['bash ".cursor/setup-worktree-unix.sh"']);
  assert.deepEqual(commandsFor(per!.block.setup, "win32"), ['powershell -NoProfile -ExecutionPolicy Bypass -File ".cursor/setup-worktree-windows.ps1"']);
  const onlyUnix = parseCursorWorktrees(JSON.stringify({ "setup-worktree-unix": ["pnpm i"] }));
  assert.deepEqual(commandsFor(onlyUnix!.block.setup, "darwin"), ["pnpm i"]);
  assert.deepEqual(commandsFor(onlyUnix!.block.setup, "win32"), [], "nothing for Windows");
});

test("Cursor: a malformed file, or a script outside the repo, gives nothing", () => {
  for (const bad of ["", "not json", "[]", '{ "setup-worktree": 3 }', '{ "setup-worktree": ["ok", null] }', '{ "setup-worktree": "../../etc/evil.sh" }', '{ "setup-worktree": "/abs/path.sh" }', '{ "setup-worktree": "C:\\\\x.ps1" }', '{ "setup-worktree": "a$(rm).sh" }', '{ "setup-worktree": [] }', '{ "other": ["x"] }'])
    assert.equal(parseCursorWorktrees(bad), null, bad);
});

test("their variables are given too: Paradev's names and Cursor's ROOT_WORKTREE_PATH", () => {
  const v = workspaceVars({ repo: "/r", path: "/w", name: "Rates", branch: "b" });
  assert.equal(v.PARADEV_ROOT_PATH, "/r");
  assert.equal(v.PARADEV_WORKSPACE_PATH, "/w");
  assert.equal(v.ROOT_WORKTREE_PATH, "/r");
});

test("Paradev's run is offered as the project's Run action", () => {
  const d = detectActions({ pkg: JSON.stringify({ scripts: { dev: "vite", run: "x" } }), run: { from: ".paradev/config.json", commands: ["bun install", "bun dev"] } });
  assert.equal(d[0]?.action.id, "run");
  assert.equal(d[0]?.action.command, "bun install && bun dev");
  assert.equal(d[0]?.from, ".paradev/config.json");
  assert.ok(!d.slice(1).some((x) => x.action.id === "run"), "no second Run");
});

test("the record keeps where setup came from; a made-up source is dropped", () => {
  const base = { id: "abcd1234", kind: "worktree", state: "ready", path: "/w", repo: "/r", branch: "b", name: "n", at: 1 };
  assert.equal(cleanWorkspace({ ...base, setup: { state: "approval", commands: ["x"], from: ".paradev/config.json" } })?.setup?.from, ".paradev/config.json");
  assert.equal(cleanWorkspace({ ...base, setup: { state: "approval", commands: ["x"], from: "<b>hi</b>" } })?.setup?.from, undefined);
});

test("a multi-repo thread's line names the repo that needs saying", () => {
  const main = { id: "abcd1234", kind: "worktree" as const, state: "ready" as const, path: "/w", repo: "/web", branch: "b", name: "Discounts", at: 1, setup: { state: "done" as const, commands: ["x"] } };
  const api = { ...main, id: "bbbb1234", path: "/w2", repo: "/api", name: "api", setup: { state: "approval" as const, commands: ["npm ci", "x"] } };
  const ws = cleanWorkspace({ ...main, repos: [api] })!;
  assert.equal(ws.repos?.[0]?.name, "api");
  assert.deepEqual(workspaceLine(ws), { text: "api wants to run 2 setup commands", tone: "needs" });
  const running = { ...ws, repos: [{ ...api, setup: { state: "running" as const, commands: ["pnpm install"], at: 0, since: 1000 } }] };
  assert.equal(workspaceLine(running, 15_000)?.text, "Setting up api · pnpm install · 14 s");
  assert.equal(workspaceLine({ ...ws, repos: [{ ...api, setup: { state: "failed" as const, commands: ["make"], at: 0, exit: 2 } }] })?.text, 'Setup failed in api at "make" (exit 2)');
});

async function repo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(scratch, "repo-"));
  const g = (...a: string[]) => execFileSync("git", a, { cwd: root, stdio: "ignore" });
  g("init", "-q", "-b", "main");
  for (const [rel, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), body);
  }
  g("add", "-A");
  g("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "start");
  return root;
}

test("a repo with only a Paradev file: its setup waits for approval, names its file, runs with Paradev's variables, and tears down", async () => {
  const root = await repo({ "app.js": "x", ".paradev/config.json": JSON.stringify({ setup: ['echo "$PARADEV_WORKSPACE_NAME:$SUPERSET_ROOT_PATH" > ran.txt'], teardown: ["echo bye > ../paradev-teardown.txt"] }) });
  const { ws } = await makeWorkspace({ cwd: root, name: "Claude Code", title: "Paradev" });
  assert.equal(ws.setup?.state, "approval");
  assert.equal(ws.setup?.from, ".paradev/config.json");
  const done = await workspaceAct(ws.path, "approve", "s1");
  assert.equal(done?.setup?.state, "done");
  assert.equal(done?.setup?.from, ".paradev/config.json");
  const { readFileSync } = await import("node:fs");
  assert.equal(readFileSync(path.join(ws.path, "ran.txt"), "utf8").trim(), `Paradev:${root}`);
  assert.equal(await teardown(ws.path), "done");
  await dropWorktree(ws.path);
});

test("Friday's own block always wins over another tool's file; the local file is read from the main checkout", async () => {
  const both = await repo({ ".friday/actions.json": JSON.stringify({ workspace: { setup: ["echo friday"] } }), ".paradev/config.json": PARADEV, ".cursor/worktrees.json": '{ "setup-worktree": ["echo cursor"] }' });
  assert.deepEqual((await setupBlock(both))?.block.setup, ["echo friday"]);
  assert.equal((await setupBlock(both))?.from, undefined);
  const cursor = await repo({ ".cursor/worktrees.json": '{ "setup-worktree": ["echo cursor"] }' });
  assert.equal((await setupBlock(cursor))?.from, ".cursor/worktrees.json");
  // Paradev's ignored local file lives only in the person's own checkout, not in a fresh copy.
  const local = await repo({ ".gitignore": ".paradev/config.local.json\n", ".paradev/config.json": '{ "setup": ["echo team"] }' });
  await writeFile(path.join(local, ".paradev", "config.local.json"), JSON.stringify({ setup: { after: ["echo mine"] } }));
  const { ws } = await makeWorkspace({ cwd: local, name: "Codex", title: "Local" });
  assert.deepEqual(ws.setup?.commands, ["echo team", "echo mine"]);
  await dropWorktree(ws.path);
  // And the per-computer file under ~/.paradev/projects/<repo path>/.
  // As runner/workspaces.ts reads it: the home folder Node knows, and the repo's path without a Windows drive letter.
  const user = path.join(homedir(), ".paradev", "projects", path.resolve(local).replace(/^[A-Za-z]:/, ""), "config.json");
  await mkdir(path.dirname(user), { recursive: true });
  await writeFile(user, JSON.stringify({ setup: ["echo this computer"] }));
  assert.deepEqual((await setupBlock(local))?.block.setup, ["echo this computer", "echo mine"]);
});
