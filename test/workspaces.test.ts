// Spec 32 workspaces: one record per copy, named for its thread, kept out of the temp folder, set up from the repo's shared block only
// once this computer allowed its exact text, its node_modules a clone of its own, and its teardown run before it goes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

// The native realpath: on Windows the temp folder can be an 8.3 short name (RUNNER~1) that git says in full, so the worktrees
// folder is set in the spelling git gives back (2026-12-16).
const scratch = realpathSync.native(await mkdtemp(path.join(tmpdir(), "friday-ws-")));
// A file as the test wrote it: Git for Windows with core.autocrlf checks text out with CRLF.
const text = (f: string) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");
// A copy-on-write clone needs a filesystem that makes one (APFS; btrfs or XFS on Linux): on the CI runner's ext4 and on Windows
// cloneDeps says no and the copy keeps its link, which is what it should do there, so the clone's own tests have nothing to clone.
const COW = (() => {
  if (process.platform === "darwin") return true;
  if (process.platform === "win32") return false;
  try {
    writeFileSync(path.join(scratch, ".cow-a"), "x");
    execFileSync("cp", ["--reflink=always", path.join(scratch, ".cow-a"), path.join(scratch, ".cow-b")], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const noCow = COW ? false : "this filesystem makes no copy-on-write clones";
process.env.FRIDAY_WORKTREES = path.join(scratch, "worktrees");
process.env.FRIDAY_STATE_DIR = path.join(scratch, "state");
process.env.FRIDAY_WORKSPACES = path.join(scratch, "state", "workspaces.json");
process.env.FRIDAY_STACKS = path.join(scratch, "state", "stacks.json");

const { branchAfterRename, branchForTitle, cleanWorkspace, titleFromMessage, commandsFor, folderShown, parseWorkspaceBlock, proposeWorkspace, titleSlug, workspaceLine, workspaceVars } = await import("../src/workspace-model.js");
const { parseActions } = await import("../src/project-actions.js");
const { INSTALL_COMMAND, cloneDeps, depsWriteGuard, makeWorkspace, runSetup, setupApproved, workspaceAct, workspaceAt } = await import("../src/runner/workspaces.js");
const { dropWorktree, restoreLane } = await import("../src/runner/git.js");
const { retireCopy } = await import("../src/runner/storage.js");

test.after(() => rm(scratch, { recursive: true, force: true }));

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

test("branch names come from the title, short, with four hex to keep two apart", () => {
  assert.equal(branchForTitle("Rates", "8da6a745"), "friday/rates-8da6");
  assert.equal(branchForTitle("Fix paginate: off by one in the cursor's last page handling", "1a2b3c4d"), "friday/fix-paginate-off-by-one-in-the-cursor-s-1a2b");
  assert.ok(titleSlug("Fix paginate: off by one in the cursor's last page handling").length <= 40);
  assert.equal(branchForTitle("Café déjà vu", "abcd0000"), "friday/cafe-deja-vu-abcd");
  assert.equal(branchForTitle("!!!", "abcd0000", "Claude Code"), "friday/claude-code-abcd", "no letters: the tool's name");
});

test("the sheet's folder reads as a person says it: ~ for home, a long one by its last two folders, /private/var as /var", () => {
  assert.equal(folderShown("/Users/arun/.friday/worktrees/shop-1a2b3c4d"), "~/.friday/worktrees/shop-1a2b3c4d");
  assert.equal(folderShown("/private/var/folders/8p/qc839wzd6ksd6w_ddpk6nw_r0000gn/T/friday-e2e-local-BCXcam/worktrees/scratch-eb785815"), "…/worktrees/scratch-eb785815");
  assert.equal(folderShown("C:\\Users\\arun\\.friday\\worktrees\\shop-1a2b3c4d"), "~\\.friday\\worktrees\\shop-1a2b3c4d");
});

test("the workspace block is checked: per-OS commands, limits, one bad entry skips the block and keeps the buttons", () => {
  const ok = parseActions(JSON.stringify({ version: 1, workspace: { setup: ["npm ci", { mac: "brew bundle", windows: "choco install x" }], teardown: "docker compose down", wait: true, ports: 10 }, actions: [{ name: "Test", command: "npm test" }] }));
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.actions.length, 1);
  assert.equal(ok.workspace?.wait, true);
  assert.equal(ok.workspace?.ports, 10);
  assert.deepEqual(commandsFor(ok.workspace!.setup, "darwin"), ["npm ci", "brew bundle"]);
  assert.deepEqual(commandsFor(ok.workspace!.setup, "linux"), ["npm ci"]);
  assert.deepEqual(commandsFor(ok.workspace!.teardown, "win32"), ["docker compose down"]);
  const bad = parseActions(JSON.stringify({ workspace: { setup: ["npm ci\nrm -rf /"] }, actions: [{ name: "Test", command: "npm test" }] }));
  assert.equal(bad.workspace, undefined);
  assert.equal(bad.actions.length, 1, "the buttons still load");
  assert.match(bad.problems[0]!.message, /one line/);
  assert.match(parseWorkspaceBlock({ setup: Array(11).fill("x") }).problems[0]!.message, /more than 10/);
  const only = parseActions(JSON.stringify({ workspace: { setup: ["make"] } }));
  assert.deepEqual(only.problems, [], "a file with only a workspace block is fine");
});

test("the live line: making, setting up with the command and the clock, approval, failed; nothing once ready", () => {
  const base = { id: "1a2b3c4d", kind: "worktree" as const, repo: "/r", path: "/w", branch: "friday/x-1a2b", name: "X", at: 0 };
  assert.equal(workspaceLine({ ...base, state: "making", step: { name: "deps", state: "running", since: 0 } }, 3000)!.text, "Dependencies · 3 s");
  assert.equal(workspaceLine({ ...base, state: "setting-up", setup: { state: "running", commands: ["pnpm install --prefer-offline"], at: 0, since: 0 } }, 14_000)!.text, "Setting up · pnpm install · 14 s");
  assert.equal(workspaceLine({ ...base, state: "ready", setup: { state: "approval", commands: ["a", "b"] } })!.tone, "needs");
  assert.equal(workspaceLine({ ...base, state: "ready", setup: { state: "failed", commands: ["npm ci", "pnpm db:migrate"], at: 1, exit: 1 } })!.text, 'Setup failed at "pnpm db:migrate" (exit 1)');
  assert.equal(workspaceLine({ ...base, state: "ready", setup: { state: "done", commands: ["a"] } }), null);
  assert.equal(cleanWorkspace({ ...base, state: "nope" }), null);
  assert.equal(cleanWorkspace({ ...base, state: "ready", setup: { state: "done", commands: ["a"], log: Array(500).fill("x") } })!.setup!.log!.length, 60);
});

test("the sheet's setup log moves while setup runs, and is the full one once it ends", async () => {
  const { setupLines } = await import("../src/client/workspace-sheet.js");
  // Fetched as step 2 started; the record the runner sends every 0.7 s has moved on. Before, the fetched one won and stood still.
  const fetched = ["$ npm ci", "added 900 packages", "$ pnpm build"];
  const record = [...fetched, "building 12/40", "building 31/40"];
  assert.deepEqual(setupLines(fetched, record, true), record);
  assert.deepEqual(setupLines(fetched, [], true), fetched, "nothing in the record yet: the fetched one");
  // Ended: the full log, fetched as it ended, over the record's end.
  const full = Array.from({ length: 200 }, (_, i) => `line ${i}`);
  assert.deepEqual(setupLines(full, record, false), full);
  assert.deepEqual(setupLines(null, record, false), record);
});

test("a linked thread says it is making its worktree until its agent first comes, not again once it has gone", async () => {
  const { makingWorktree } = await import("../src/client/workspace-sheet.js");
  const linked = { options: { parent: "p1" }, engines: {} } as unknown as Parameters<typeof makingWorktree>[0];
  assert.equal(makingWorktree(linked, null), true, "nothing attached yet");
  const gone = { ...linked, engines: { main: { tool: "claude", cwd: "/w/x", online: false } } } as unknown as Parameters<typeof makingWorktree>[0];
  assert.equal(makingWorktree(gone, null), false, "its agent had its folder, and went");
  const expected = { ...linked, engines: { main: { tool: "claude", cwd: "", online: false } } } as unknown as Parameters<typeof makingWorktree>[0];
  assert.equal(makingWorktree(expected, null), true, "expected, not attached yet");
  assert.equal(makingWorktree({ ...linked, options: { parent: "p1", shared: true } } as never, null), false, "in its parent's worktree");
});

test("the Work in pill says where a start goes: Container only for a tool the sandbox runs", async () => {
  const { workInShown } = await import("../src/client/work-in-picker.js");
  const box = { kind: "container" as const, network: true };
  assert.deepEqual(workInShown(box, true, true), box);
  // A custom ACP agent starts unboxed in this folder (Code.tsx `sandboxed`, `ownWorkspace`): the pill said "Container".
  assert.deepEqual(workInShown(box, true, false), { kind: "folder" });
  assert.deepEqual(workInShown({ kind: "worktree" }, false, true), { kind: "folder" });
  assert.deepEqual(workInShown({ kind: "worktree" }, true, false), { kind: "worktree" });
});

test("the variables setup is given carry Conductor's and Paradev's names too", () => {
  const v = workspaceVars({ repo: "/r", path: "/w", name: "Rates", branch: "friday/rates-1a2b", thread: "s1", ports: [41000, 41019] });
  assert.equal(v.FRIDAY_THREAD, "s1");
  assert.equal(v.PORT, "41000");
  assert.equal(v.FRIDAY_PORT_COUNT, "20");
  assert.equal(v.CONDUCTOR_ROOT_PATH, "/r");
  assert.equal(v.SUPERSET_WORKSPACE_PATH, "/w");
});

test("a first block is proposed from the repo's files, no model call", () => {
  const b = proposeWorkspace({ files: ["pnpm-lock.yaml", "package.json", "docker-compose.yml", ".gitmodules"], pkg: JSON.stringify({ scripts: { "db:migrate": "x" } }) });
  assert.deepEqual(b.setup, ["git submodule update --init", "pnpm install --prefer-offline", "pnpm db:migrate"]);
  assert.deepEqual(b.teardown, ["docker compose down"]);
});

test("install commands are known; one in a copy turns its node_modules link into its own folder, never the person's", async (t) => {
  assert.ok(INSTALL_COMMAND.test("npm install left-pad"));
  assert.ok(INSTALL_COMMAND.test("cd web && pnpm add zod"));
  assert.ok(!INSTALL_COMMAND.test("npm test"));
  assert.ok(!INSTALL_COMMAND.test("npm run install-hooks"));
  const root = await repo({ ".gitignore": "node_modules/\n", "package.json": "{}", "package-lock.json": "{\"a\":1}" });
  await mkdir(path.join(root, "node_modules", "left-pad"), { recursive: true });
  await writeFile(path.join(root, "node_modules", "left-pad", "index.js"), "mine");
  const { ws } = await makeWorkspace({ cwd: root, name: "Claude Code", title: "Guard deps" });
  t.after(() => dropWorktree(ws.path).then(() => {}));
  // The clone may already have replaced the link; the guard only ever takes a link out.
  const nm = path.join(ws.path, "node_modules");
  if (lstatSync(nm).isSymbolicLink()) {
    assert.deepEqual(await depsWriteGuard(ws.path, "npm install x"), ["node_modules"]);
    assert.ok(!existsSync(nm));
  }
  assert.equal(readFileSync(path.join(root, "node_modules", "left-pad", "index.js"), "utf8"), "mine", "the person's folder is untouched");
});

test("a cloned node_modules leaves out a stray node_modules/node_modules link, so a second React can't load", { skip: noCow }, async () => {
  const root = path.join(scratch, "clone-root");
  const other = path.join(scratch, "other-install");
  const dir = path.join(scratch, "clone-copy");
  await mkdir(path.join(root, "node_modules", "react"), { recursive: true });
  await writeFile(path.join(root, "node_modules", "react", "index.js"), "one");
  await mkdir(path.join(other, "react"), { recursive: true });
  symlinkSync(other, path.join(root, "node_modules", "node_modules"));
  await mkdir(dir, { recursive: true });
  symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"));
  // One a runner killed mid-clone left behind (no process has that pid now) goes; nothing else in the copy is touched.
  const dead = path.join(dir, ".node_modules.friday-999999");
  await mkdir(path.join(dead, "react"), { recursive: true });
  await writeFile(path.join(dir, "keep.txt"), "mine");
  const stale = path.join(scratch, ".clone-copy.node_modules.friday-999998");
  await mkdir(stale, { recursive: true });
  assert.equal(await cloneDeps(root, dir), true);
  assert.ok(!existsSync(dead), "the half-made clone a killed runner left is gone");
  // Made beside the copy, never in it (a checkpoint taken mid-clone saved its files), and nothing left there once swapped in.
  assert.ok(!existsSync(stale), "a stale clone beside the copy is swept on the next one");
  assert.deepEqual(readdirSync(scratch).filter((n) => n.includes("node_modules.friday-")), []);
  assert.deepEqual(readdirSync(dir).filter((n) => n.includes("node_modules.friday-")), []);
  assert.equal(readFileSync(path.join(dir, "keep.txt"), "utf8"), "mine");
  assert.ok(!lstatSync(path.join(dir, "node_modules")).isSymbolicLink(), "the copy has its own folder");
  assert.equal(readFileSync(path.join(dir, "node_modules", "react", "index.js"), "utf8"), "one");
  assert.ok(!existsSync(path.join(dir, "node_modules", "node_modules")), "the stray link stays behind");
  assert.ok(lstatSync(path.join(root, "node_modules", "node_modules")).isSymbolicLink(), "the main checkout is untouched");
});

test("a workspace is one record, named for its title, out of the temp folder; setup waits for approval of its exact text", async (t) => {
  const actions = { version: 1, workspace: { setup: ["echo one > setup-ran.txt", "echo $FRIDAY_WORKSPACE_NAME:$PORT >> setup-ran.txt"], teardown: ["echo bye > ../teardown-ran.txt"] } };
  const root = await repo({ ".gitignore": "node_modules/\n", "app.js": "x", ".friday/actions.json": JSON.stringify(actions) });
  const { ws, made } = await makeWorkspace({ cwd: root, name: "Claude Code", title: "Rates" });
  assert.match(made.branch, /^friday\/rates-[0-9a-f]{4}$/);
  assert.ok(ws.path.startsWith(process.env.FRIDAY_WORKTREES!), "in the worktrees folder");
  assert.ok(!ws.path.startsWith(tmpdir()) || tmpdir() === scratch.slice(0, tmpdir().length), "never the temp folder's own race folder");
  assert.equal(ws.name, "Rates");
  assert.equal(ws.repo, root);
  assert.ok(ws.ports && ws.ports[1] - ws.ports[0] === 19);
  assert.equal(ws.setup?.state, "approval", "a repo's setup never runs unasked");
  assert.equal(workspaceAt(ws.path)?.id, ws.id);
  assert.ok(!existsSync(path.join(ws.path, "setup-ran.txt")));
  // Allowed by the person: it runs, with the workspace's variables, and the record says done.
  const after = await workspaceAct(ws.path, "approve", "sid1");
  assert.equal(after?.setup?.state, "done");
  assert.equal(after?.state, "ready");
  const ran = readFileSync(path.join(ws.path, "setup-ran.txt"), "utf8");
  assert.match(ran, new RegExp(`one\\nRates:${ws.ports![0]}`));
  assert.ok(setupApproved(root, { setup: actions.workspace.setup, teardown: actions.workspace.teardown }));
  // The next workspace of the same repo runs it without asking.
  const second = await makeWorkspace({ cwd: root, name: "Codex", title: "Totals" });
  assert.equal(second.ws.setup?.state, "running");
  assert.equal((await runSetup(second.ws.path))?.setup?.state, "done");
  // Teardown before it goes, and the record says gone.
  assert.ok(await dropWorktree(second.ws.path));
  assert.equal(readFileSync(path.join(second.ws.path, "..", "teardown-ran.txt"), "utf8").trim(), "bye");
  assert.equal(workspaceAt(second.ws.path)?.state, "gone");
  t.after(() => dropWorktree(ws.path).then(() => {}));
});

test("a changed setup asks again; a failing one says where, keeps the log, and leaves the workspace usable", async (t) => {
  const root = await repo({ "app.js": "x", ".friday/actions.json": JSON.stringify({ workspace: { setup: ["echo fine", "echo broke >&2; exit 3", "echo never"] } }) });
  const { ws } = await makeWorkspace({ cwd: root, name: "Claude Code", title: "Flaky" });
  t.after(() => dropWorktree(ws.path).then(() => {}));
  const failed = await workspaceAct(ws.path, "approve");
  assert.equal(failed?.setup?.state, "failed");
  assert.equal(failed?.setup?.at, 1);
  assert.equal(failed?.setup?.exit, 3);
  assert.equal(failed?.state, "ready");
  assert.ok(failed?.setup?.log?.some((l) => l.includes("broke")));
  assert.equal(workspaceLine(failed)!.text, 'Setup failed at "echo broke" (exit 3)');
  // The file changes: a retry asks again rather than running text nobody allowed.
  await writeFile(path.join(ws.path, ".friday/actions.json"), JSON.stringify({ workspace: { setup: ["echo changed"] } }));
  const again = await workspaceAct(ws.path, "retry");
  assert.equal(again?.setup?.state, "approval");
  const skipped = await workspaceAct(ws.path, "skip");
  assert.equal(skipped?.setup?.state, "skipped");
});

test("a racer's copy is made in the worktrees folder, named for the race", async (t) => {
  const root = await repo({ "app.js": "x" });
  const { ws } = await makeWorkspace({ cwd: root, title: "Race · A · Codex" });
  t.after(() => dropWorktree(ws.path).then(() => {}));
  assert.ok(ws.path.startsWith(process.env.FRIDAY_WORKTREES!));
  assert.match(ws.branch, /^friday\/race-a-codex-[0-9a-f]{4}$/);
});

test("with the same lockfile, node_modules becomes a copy-on-write clone of its own: a write there never reaches the person's", { skip: noCow }, async (t) => {
  const root = await repo({ ".gitignore": "node_modules/\n", "package.json": "{}", "package-lock.json": "{\"a\":1}" });
  await mkdir(path.join(root, "node_modules", "dep"), { recursive: true });
  await writeFile(path.join(root, "node_modules", "dep", "index.js"), "original");
  const { ws } = await makeWorkspace({ cwd: root, name: "Claude Code", title: "Clone deps" });
  t.after(() => dropWorktree(ws.path).then(() => {}));
  for (let i = 0; i < 100 && workspaceAt(ws.path)?.deps !== "clone"; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(workspaceAt(ws.path)?.deps, "clone");
  const nm = path.join(ws.path, "node_modules");
  assert.ok(!lstatSync(nm).isSymbolicLink());
  await writeFile(path.join(nm, "dep", "index.js"), "changed in the copy");
  assert.equal(readFileSync(path.join(root, "node_modules", "dep", "index.js"), "utf8"), "original");
  // Its own folder goes with it; the person's stays.
  assert.ok(await dropWorktree(ws.path));
  assert.ok(existsSync(path.join(root, "node_modules", "dep", "index.js")));
});

test("a container workspace: Friday's MCP shim and its URL file mounted read-only, host.docker.internal added, ports on loopback only", async () => {
  const { sandboxLaunch } = await import("../src/runner/sandbox.js");
  const l = sandboxLaunch({ tool: "claude", cwd: "/w", home: "/h", network: true, readOnly: ["/s/friday-mcp.mjs", "/s/mesh/a.box.url"], ports: [41000, 41019], hostGateway: true, platform: "darwin" });
  const args = l.prefix.join(" ");
  assert.match(args, /-v \/s\/friday-mcp\.mjs:\/s\/friday-mcp\.mjs:ro/);
  assert.match(args, /-v \/s\/mesh\/a\.box\.url:\/s\/mesh\/a\.box\.url:ro/);
  assert.match(args, /-p 127\.0\.0\.1:41000-41019:41000-41019/);
  assert.match(args, /--add-host host\.docker\.internal:host-gateway/);
  const off = sandboxLaunch({ tool: "claude", cwd: "/w", home: "/h", network: false, ports: [41000, 41019], platform: "darwin" }).prefix.join(" ");
  assert.doesNotMatch(off, /-p /, "no network, no ports");
  const { boxedMcp } = await import("../src/runner/friday-mcp.js");
  const urlFile = path.join(scratch, "x.url");
  await writeFile(urlFile, "http://127.0.0.1:5555/mesh/tok");
  const b = await boxedMcp({ url: "http://127.0.0.1:5555/mesh/tok", urlFile });
  assert.equal(b.spec.command, "node");
  assert.equal(readFileSync(b.spec.env.FRIDAY_MESH_FILE!, "utf8"), "http://host.docker.internal:5555/mesh/tok");
});

test("ports: each thread's servers are found under it by their tag, and one worktree's preview never lists another's app as its own", async (t) => {
  const { tagsIn, listServers } = await import("../src/runner/ports.js");
  assert.deepEqual(tagsIn("node server.js PATH=/bin FRIDAY_THREAD=s-123 FRIDAY_WORKSPACE_PATH=/w/a b HOME=/h"), { thread: "s-123", workspace: "/w/a b" });
  assert.deepEqual(tagsIn("FOO=1\0FRIDAY_THREAD=s9\0"), { thread: "s9" });
  if (process.platform === "win32") return;
  const root = await repo({ "app.js": "x" });
  const a = (await makeWorkspace({ cwd: root, name: "Claude Code", title: "Preview A" })).ws;
  const b = (await makeWorkspace({ cwd: root, name: "Codex", title: "Preview B" })).ws;
  const { spawn } = await import("node:child_process");
  const serve = (ws: typeof a, sid: string) =>
    spawn(process.execPath, ["-e", `require("http").createServer((q,s)=>s.end("${sid}")).listen(${ws.ports![0]},"127.0.0.1")`], { cwd: ws.path, env: { ...process.env, FRIDAY_THREAD: sid, FRIDAY_WORKSPACE_PATH: ws.path }, stdio: "ignore" });
  const pa = serve(a, "thread-a");
  const pb = serve(b, "thread-b");
  t.after(async () => (pa.kill(), pb.kill(), await dropWorktree(a.path), await dropWorktree(b.path)));
  let fromA: Awaited<ReturnType<typeof listServers>> = [];
  for (let i = 0; i < 40; i++) {
    fromA = await listServers(a.path);
    if (fromA.some((s) => s.port === b.ports![0]) && fromA.some((s) => s.port === a.ports![0])) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  const mine = fromA.find((s) => s.port === a.ports![0]);
  const theirs = fromA.find((s) => s.port === b.ports![0]);
  assert.equal(mine?.here, true);
  assert.equal(mine?.thread, "thread-a");
  assert.equal(theirs?.here ?? false, false, "another worktree's server is not this preview's");
  assert.ok(a.ports![0] !== b.ports![0], "two blocks, no collision");
});

test("the write guard: Claude Code's PreToolUse hook asks this runner, which refuses a write to a file another thread holds, before it happens", async () => {
  const { openFridayMcp, ensureGuardShim } = await import("../src/runner/friday-mcp.js");
  const { guardAnswer, guardedPath, guardSettings } = await import("../src/runner/tool-hooks.js");
  assert.equal(guardedPath({ tool_name: "Write", tool_input: { file_path: "/w/cart.js" } }), "/w/cart.js");
  assert.equal(guardedPath({ tool_name: "Read", tool_input: { file_path: "/w/cart.js" } }), null);
  assert.equal(guardAnswer(null, "cart.js"), null);
  const f = await openFridayMcp({ tools: async () => ({ tools: [] }), call: async () => ({}), guard: async (e) => guardAnswer(guardedPath(e) === "/w/cart.js" ? "Tax" : null, "cart.js") }, process.execPath);
  const script = await ensureGuardShim();
  const settings = JSON.parse(guardSettings({ node: process.execPath, script, urlFile: f.urlFile }));
  const cmd = settings.hooks.PreToolUse[0].hooks[0].command as string;
  assert.match(settings.hooks.PreToolUse[0].matcher, /Write/);
  const { exec } = await import("node:child_process");
  const ask = (input: unknown) =>
    new Promise<string>((resolve) => {
      const p = exec(cmd, (_e, out) => resolve(String(out)));
      p.stdin!.end(JSON.stringify(input));
    });
  const denied = JSON.parse(await ask({ tool_name: "Write", tool_input: { file_path: "/w/cart.js" } }));
  assert.equal(denied.hookSpecificOutput.permissionDecision, "deny");
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /"Tax" has changed cart\.js/);
  assert.equal(await ask({ tool_name: "Write", tool_input: { file_path: "/w/other.js" } }), "", "anything else goes ahead");
  f.close();
});

test("another computer, nothing pushed: a thread starts there from a bundle of this folder, and its work comes back as one", async (t) => {
  const { packWork, unpackWork, receiveWork } = await import("../src/runner/move.js");
  // "origin", this computer's clone with unpushed work, and the other computer's clone.
  const origin = await repo({ "app.js": "v1\n" });
  const here = path.join(scratch, "here");
  const there = path.join(scratch, "there");
  execFileSync("git", ["clone", "-q", origin, here]);
  execFileSync("git", ["clone", "-q", origin, there]);
  const g = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd }).toString();
  g(here, "checkout", "-q", "-b", "feature/rates");
  await writeFile(path.join(here, "rates.js"), "export const rate = 1\n");
  g(here, "add", "-A");
  g(here, "commit", "-qm", "rates, not pushed");
  await writeFile(path.join(here, "app.js"), "v2, not committed\n");
  // Sent: the unpushed commit and the uncommitted change, into a workspace there named for the thread.
  const packed = await packWork(here);
  assert.equal(packed.unpushed, 1);
  const u = await unpackWork(there, packed, "Claude Code", { title: "Totals in the currency", machine: "mac-mini" });
  t.after(() => dropWorktree(u.path).then(() => {}));
  assert.match(u.branch, /^friday\/totals-in-the-currency-[0-9a-f]{4}$/);
  assert.equal(text(path.join(u.path, "rates.js")), "export const rate = 1\n", "the unpushed commit is there");
  assert.equal(text(path.join(u.path, "app.js")), "v2, not committed\n", "and the uncommitted change");
  const ws = workspaceAt(u.path);
  assert.equal(ws?.kind, "machine");
  assert.equal(ws?.machine, "mac-mini");
  // The agent there commits, and leaves one change uncommitted.
  await writeFile(path.join(u.path, "totals.js"), "export const total = 2\n");
  g(u.path, "add", "-A");
  g(u.path, "commit", "-qm", "totals");
  await writeFile(path.join(u.path, "notes.md"), "left uncommitted\n");
  // Back: bundled there, fetched here onto the same branch name, in a worktree here.
  const back = await receiveWork(here, await packWork(u.path), u.branch, "mac-mini");
  t.after(() => dropWorktree(back.path).then(() => {}));
  assert.equal(back.branch, u.branch);
  assert.equal(text(path.join(back.path, "totals.js")), "export const total = 2\n");
  assert.equal(text(path.join(back.path, "notes.md")), "left uncommitted\n", "nothing left behind");
  assert.match(g(here, "log", "--format=%s", u.branch), /totals/);
  assert.equal(g(origin, "branch", "--list", "friday/*").trim(), "", "nothing was pushed");
});

test("a workspace removed from its sheet comes back on its branch, named for its title, when its thread is written to again", async () => {
  const root = await repo({ "app.js": "x" });
  const { ws } = await makeWorkspace({ cwd: root, name: "Claude Code", title: "Totals in the picked currency" });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "its work"], { cwd: ws.path });
  assert.notEqual(await retireCopy(ws.path), "kept");
  assert.ok(!existsSync(ws.path), "removed");
  // The branch is friday/totals-in-the-picked-currency-1a2b (four hex), the folder scratch-1a2b3c4d (eight): found by the four.
  assert.equal(await restoreLane(ws.path, root), ws.path);
  assert.equal(execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: ws.path, encoding: "utf8" }).trim(), ws.branch);
  assert.equal(execFileSync("git", ["log", "-1", "--format=%s"], { cwd: ws.path, encoding: "utf8" }).trim(), "its work");
});

test("a linked thread opened with no task is named by its first message; its branch follows only while it is the one named for the old title", () => {
  assert.equal(titleFromMessage("Add a dark mode toggle to settings\n\nand keep it in localStorage"), "Add a dark mode toggle to settings");
  assert.equal(titleFromMessage("   "), "");
  assert.ok(titleFromMessage("word ".repeat(30)).length <= 60);
  const was = "Claude Code beside Add multi-currency to checkout";
  const auto = branchForTitle(was, "9f3c1234");
  assert.equal(branchAfterRename(auto, was, "Add a dark mode toggle"), "friday/add-a-dark-mode-toggle-9f3c");
  assert.equal(branchAfterRename("friday/my-own-name-9f3c", was, "Add a dark mode toggle"), null, "a branch named by hand stays");
  assert.equal(branchAfterRename("main", was, "Add a dark mode toggle"), null);
});
