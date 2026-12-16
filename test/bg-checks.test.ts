import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { BgChecks, checkLine, checksUnder, listProcs, parsePsGroups, shownCommand, BG_WATCH_MS, type BgProc } from "../src/runner/bg-checks.js";
import { checkingNow } from "../src/checking-now.js";
import type { SessionEvent } from "../src/types.js";

test("a command line reads as a check of the work only when it is one: suites, types, lint, builds; never servers or the tools", () => {
  assert.equal(shownCommand(`/bin/zsh -lc "npm test 2>&1 | tail -40"`), "npm test 2>&1 | tail -40");
  assert.equal(shownCommand("/usr/local/bin/node /repo/node_modules/.bin/vitest run"), "node /repo/node_modules/.bin/vitest run");
  assert.equal(shownCommand(`cmd.exe /c "npm run typecheck"`), "npm run typecheck");
  for (const yes of [`/bin/zsh -lc "npm test"`, "bash -c 'pytest -q'", "node node_modules/.bin/tsc --noEmit", "cargo test", "go test ./...", "npx playwright test", "npm run lint", "npm run build", `sh -c "npx eslint src"`]) assert.ok(checkLine(yes), yes);
  for (const no of ["npm run dev", "vite --port 5173", "node server.js", "tail -f app.log", "codex app-server", "/Applications/Cursor.app/x/cursor-agent --print", "node /x/friday-mcp.mjs", "sleep 30", `/bin/zsh -lc "git status"`]) assert.ok(!checkLine(no), no);
});

test("the checks under a tool are the highest ones in its tree, found by parent or, once it has exited, by its process group", () => {
  const ps = parsePsGroups(
    [
      "  100     1   100 codex app-server",
      "  200   100   100 /bin/zsh -lc npm test",
      "  201   200   100 node /usr/local/bin/npm test",
      "  202   201   100 node scripts/test.mjs",
      "  300   100   100 /bin/zsh -lc npm run dev",
      "  400     1   100 /bin/zsh -lc npx tsc --noEmit", // left to the system when its tool exited: still in group 100
      "  500     1   500 npm test", // someone else's
    ].join("\n"),
  );
  assert.equal(ps.length, 7);
  assert.deepEqual(checksUnder(ps, 100), [
    { pid: 200, what: "npm test" },
    { pid: 400, what: "npx tsc --noEmit" },
  ]);
  assert.deepEqual(checksUnder(ps, 999), []);
});

test("a check is said running as the turn ends, then done when it exits, and checking-now reads Checking until then", async () => {
  const said: { id: string; status: string; description?: string }[] = [];
  const procs: BgProc[] = [
    { pid: 10, ppid: 1, pgid: 10, cmd: "cursor-agent --print" },
    { pid: 11, ppid: 10, pgid: 10, cmd: `/bin/bash -c "npm test"` },
  ];
  let up = true;
  let now = 1_000;
  const bg = new BgChecks((b) => said.push(b), { list: async () => procs, alive: () => up, now: () => now, everyMs: 60_000 });
  assert.equal(await bg.afterTurn([10]), 1);
  assert.equal(await bg.afterTurn([10]), 0, "said once");
  assert.equal(said[0]!.status, "running");
  assert.equal(said[0]!.description, "npm test");

  // As the session sees it: the turn ended done, then the runner's background command.
  const ev = (seq: number, ts: number, body: unknown): SessionEvent => ({ seq, ts, actor: { id: "a", name: "Cursor", kind: "agent" }, body, lane: "main" }) as unknown as SessionEvent;
  const log = [ev(1, 900, { type: "run.started", id: "t" }), ev(2, 1_000, { type: "run.ended", id: "t", outcome: "done" }), ev(3, 1_001, { ...said[0], type: "agent.task", agentType: "command", background: true })];
  assert.equal(checkingNow(log, "main", 2_000)?.by, "agent");

  bg.look();
  assert.equal(said.length, 1, "still running");
  up = false;
  bg.look();
  assert.deepEqual(said[1], { type: "agent.task", id: said[0]!.id, status: "done" });
  assert.equal(bg.size, 0);
  assert.equal(checkingNow([...log, ev(4, 3_000, said[1])], "main", 3_100), null, "Done once it exits");

  // One that never ends is let go after an hour.
  up = true;
  await bg.afterTurn([10]);
  now += BG_WATCH_MS + 1;
  bg.look();
  assert.equal(said.at(-1)!.status, "stopped");
});

test("a real test command left running by a tool's process is found and seen to finish", { skip: process.platform === "win32" }, async () => {
  // The "tool": a shell that starts a check in the background and stays (as Codex's app-server does).
  const tool = spawn("/bin/sh", ["-c", `/bin/sh -c "sleep 1; echo vitest-run done" & wait`], { detached: true, stdio: "ignore" });
  try {
    await new Promise((r) => setTimeout(r, 300));
    const found = checksUnder(await listProcs(), tool.pid!);
    assert.equal(found.length, 1, JSON.stringify(found));
    assert.match(found[0]!.what, /vitest-run/);
    const said: { status: string }[] = [];
    const bg = new BgChecks((b) => said.push(b), { everyMs: 100 });
    await bg.afterTurn([tool.pid]);
    const until = Date.now() + 5_000;
    while (said.length < 2 && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    bg.stop();
    assert.deepEqual(said.map((s) => s.status), ["running", "done"]);
  } finally {
    try {
      process.kill(-tool.pid!, "SIGKILL");
    } catch {
      /* gone */
    }
  }
});
