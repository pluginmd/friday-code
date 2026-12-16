// What reaches the phone, and when (phone-timing.ts; spec 28 behaviour 9).
import assert from "node:assert/strict";
import test from "node:test";
import type { Attention } from "../src/attention.js";
import { DoneBatch } from "../src/local/phone-push.js";
import { awayQuiets, delayFor, doneEveryFor, FAILURE_GATHER_MS, phoneItems, QUESTION_WAIT_MS, whenFor } from "../src/phone-timing.js";
import { DEFAULT_DONE_EVERY } from "../src/local/phone-push.js";

const at = (kind: Attention["kind"]) => ({ sid: "s", title: "t", kind, text: "x", seq: 1 }) as Attention;

test("a waiting question waits three minutes; a failure goes at once; a finished run starts no timer", () => {
  assert.equal(QUESTION_WAIT_MS, 3 * 60_000);
  assert.equal(whenFor("engine.approval"), "question");
  assert.equal(whenFor("agent.question"), "question");
  assert.equal(whenFor("run.ended", "error"), "failure");
  assert.equal(whenFor("run.ended", "done"), null);
  assert.equal(whenFor("agent.message"), null);
  assert.equal(delayFor("question"), 180_000);
  assert.equal(delayFor("failure"), FAILURE_GATHER_MS);
  assert.ok(FAILURE_GATHER_MS < 5000);
});

test("when the timer fires, only what still waits goes, and only if it wasn't seen on the computer", () => {
  const list = [at("approval"), at("stopped"), at("question")];
  assert.deepEqual(phoneItems(list, "question", { seen: false, away: false }).map((i) => i.kind), ["approval", "question"]);
  assert.deepEqual(phoneItems(list, "failure", { seen: false, away: false }).map((i) => i.kind), ["stopped"]);
  assert.deepEqual(phoneItems(list, "question", { seen: true, away: false }), [], "seen at the computer: nothing");
  assert.deepEqual(phoneItems([], "question", { seen: false, away: false }), [], "answered meanwhile: nothing");
});

test("quiet hours follow Away: nothing pushes while Away", () => {
  assert.deepEqual(phoneItems([at("approval"), at("stopped")], "question", { seen: false, away: true }), []);
  assert.deepEqual(phoneItems([at("approval"), at("stopped")], "failure", { seen: false, away: true }), []);
});

test("Away quiets the crew's places only, never a coding session the person runs (N-020)", () => {
  assert.equal(awayQuiets({ until: 1, since: 0 }, true), true);
  assert.equal(awayQuiets({ until: 1, since: 0 }, false), false);
  assert.equal(awayQuiets(null, true), false);
});

test("a finished task never pushes on its own: the batched done push is off until it is turned on", () => {
  assert.equal(DEFAULT_DONE_EVERY, 0);
});

test("a mate's finished work is pushed only when its own switch is on; other sessions follow Settings", () => {
  assert.equal(doneEveryFor({}, 30), 0, "a mate with no switch says nothing, whatever Settings says");
  assert.equal(doneEveryFor({ phoneDone: false }, 30), 0);
  assert.equal(doneEveryFor({ phoneDone: true }, 30), 30, "the pace is Settings'");
  assert.equal(doneEveryFor({ phoneDone: true }, 0), 15, "switched on with Settings off: every 15 minutes");
  assert.equal(doneEveryFor(undefined, 0), 0, "a session that is no mate's follows Settings alone");
  assert.equal(doneEveryFor(undefined, 15), 15);
});

test("a batch told its own pace queues for a switched-on mate even when Settings is off, and drops it when off", async () => {
  const sent: string[] = [];
  const batch = new DoneBatch({ push: { on: true, done: async (k: string) => (sent.push(k), 1) } as never, every: async () => 0, gather: 5, schedule: ((fn: () => void) => setTimeout(fn, 5)) as never });
  const item = (once: string) => ({ who: "Ivy", what: "Filed", sid: "s", once });
  await batch.add(item("a"), doneEveryFor({ phoneDone: false }, 0));
  assert.equal(batch.pending, 0);
  await batch.add(item("b"), doneEveryFor({ phoneDone: true }, 0));
  assert.equal(batch.pending, 1);
  await batch.flush();
  assert.equal(sent.length, 1);
});
