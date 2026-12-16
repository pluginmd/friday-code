// Checking now (checking-now.ts): a thread whose own test suite still runs in the background after its turn ended reads Checking with a
// clock, never Done, until the suite is heard to end (Arun, 2026-12-14: "add better status checking for when the threads are running
// tests"); a dev server or a watcher never counts; one at work again is Working, not Checking.
import assert from "node:assert/strict";
import test from "node:test";
import { CHECK_CAP_MS, checkCommand, checkingNow, checkingWord } from "../src/checking-now.js";
import { idleTaskEnd } from "../src/runner/adapters.js";
import type { SessionEvent } from "../src/types.js";

const tool = { id: "claude", name: "Claude Code", kind: "agent" as const };
const evs = (rows: [number, object][]): SessionEvent[] => rows.map(([ts, body], i) => ({ seq: i + 1, ts, actor: tool, body }) as unknown as SessionEvent);
const T = 1_000_000;
const turn = (more: [number, object][] = []) =>
  evs([
    [T, { type: "run.started", causedBy: 0 }],
    [T + 1000, { type: "agent.task", id: "b1", status: "running", description: "Run the full test suite", agentType: "command", background: true }],
    [T + 2000, { type: "agent.message", text: "Now waiting on the suite; I'll be woken when it finishes.", toolCalls: [] }],
    [T + 3000, { type: "run.ended", outcome: "done" }],
    ...more,
  ]);

test("a turn that ended with its suite running in the background reads Checking, with a clock from when the suite began", () => {
  const c = checkingNow(turn(), "main", T + 43_000);
  assert.deepEqual(c, { by: "agent", since: T + 1000, what: "Run the full test suite" });
  assert.equal(checkingWord(c!, T + 43_000), "Checking · 0:42");
});

test("once the suite is heard to end, or the lane is at work again, it is no longer Checking", () => {
  assert.equal(checkingNow(turn([[T + 50_000, { type: "agent.task", id: "b1", status: "done" }]]), "main", T + 60_000), null);
  assert.equal(checkingNow(turn([[T + 50_000, { type: "run.started", causedBy: 0 }]]), "main", T + 60_000), null);
});

test("past the cap a suite never heard of again stops reading Checking", () => {
  assert.equal(checkingNow(turn(), "main", T + 1000 + CHECK_CAP_MS + 1), null);
});

test("only a check of the work counts: tests, types, lint, a build; never a dev server or a watcher", () => {
  for (const w of ["Run the full test suite", "npm test", "npx vitest run", "Type check", "tsc --noEmit", "Run e2e specs", "cargo test", "npm run build"]) assert.ok(checkCommand(w), w);
  for (const w of ["Start the dev server", "npm run dev", "Watch the logs", "vite serve", "tail -f server.log"]) assert.ok(!checkCommand(w), w);
});

test("a background task's end heard between turns becomes its agent.task update", () => {
  assert.deepEqual(idleTaskEnd({ subtype: "task_notification", task_id: "b1", status: "completed", summary: "42 passed" }), { id: "b1", status: "done", summary: "42 passed" });
  assert.deepEqual(idleTaskEnd({ subtype: "task_updated", task_id: "b1", patch: { status: "failed" } }), { id: "b1", status: "error" });
  assert.equal(idleTaskEnd({ subtype: "task_updated", task_id: "b1", patch: { status: "running" } }), null);
});
