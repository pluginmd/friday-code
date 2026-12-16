import assert from "node:assert/strict";
import { test } from "node:test";
import { limitedTask } from "../src/limit-handoff.js";
import type { ActorRef, EventBody, SessionEvent } from "../src/types.js";

/**
 * The task handed on when a tool runs out of usage is what the run was asked, all of it that matters: a long pasted spec
 * followed by a correction steered in mid-run used to reach the next agent without the correction, which was cut at 7000
 * characters from the end.
 */

const ada: ActorRef = { id: "u-ada", name: "Ada", kind: "human" };
const tool: ActorRef = { id: "engine", name: "Claude Code", kind: "agent" };

const log = (rows: [ActorRef, EventBody][]): SessionEvent[] => rows.map(([actor, body], i) => ({ seq: i + 1, ts: 0, actor, body, lane: "lc" }) as SessionEvent);

test("a long task and the correction after it both reach the next agent, and it stays within its size", () => {
  const spec = `Build the checkout. ${"Every line item shows its tax. ".repeat(224)}`;
  assert.ok(spec.length > 6800);
  const e = log([
    [ada, { type: "instruction", text: spec, interrupt: false }],
    [tool, { type: "run.started", causedBy: 1 }],
    [tool, { type: "instructions.delivered", seqs: [1] }],
    [ada, { type: "instruction", text: "Don't touch the auth code.", interrupt: false }],
    [tool, { type: "instructions.delivered", seqs: [4] }],
    [tool, { type: "run.ended", outcome: "error", error: "usage limit reached" }],
  ]);
  const task = limitedTask(e, "lc", 2, 6);
  assert.ok(task.length <= 7000, `${task.length} characters`);
  assert.ok(task.startsWith("Ada: Build the checkout."), "the task's own start");
  assert.ok(task.endsWith("Ada: Don't touch the auth code."), "and the newest instruction, whole");
});

test("a task that fits is handed on as it is", () => {
  const e = log([
    [ada, { type: "instruction", text: "Fix the cart total.", interrupt: false }],
    [tool, { type: "run.started", causedBy: 1 }],
    [tool, { type: "instructions.delivered", seqs: [1] }],
    [tool, { type: "run.ended", outcome: "error", error: "usage limit reached" }],
  ]);
  assert.equal(limitedTask(e, "lc", 2, 4), "Ada: Fix the cart total.");
});
