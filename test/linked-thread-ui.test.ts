import { test } from "node:test";
import assert from "node:assert/strict";
import { runOptions } from "../src/client/second-writer-offer.js";
import { ENGINE_MODEL_INFO } from "../src/types.js";
import { captainMenu, MERGE_WORDS, mergeNow, queuedWhy } from "../src/client/group-strip.js";
import type { GroupView, StripTask } from "../src/group-run.js";
import type { CombineView } from "../src/thread-split.js";
import type { SessionEvent } from "../src/types.js";
import type { Ctx } from "../src/client/activity/fold.js";
import { talkHead } from "../src/client/talk-head.js";
import { closedRun } from "../src/client/ThreadSplit.js";

test("the linked thread dialog's model · account list: the usual one first, latest models only, each account when there are several", () => {
  const one = runOptions(ENGINE_MODEL_INFO.claude, [{ id: "default", label: "Main" }]);
  assert.equal(one[0]!.value, "");
  assert.equal(one[0]!.label, "Usual model");
  // One account: models only, no account in the label; Smart, gated and older models stay off the short list.
  assert.ok(one.slice(1).every((o) => !o.label.includes(" · ")));
  assert.ok(one.some((o) => o.label === "Opus 5.5"));
  assert.ok(!one.some((o) => /Smart|Mythos|Opus 4\.8/.test(o.label)));
  const three = runOptions(ENGINE_MODEL_INFO.claude, [
    { id: "default", label: "Main" },
    { id: "team-1", label: "Team 1" },
    { id: "team-3", label: "Team 3" },
  ]);
  assert.equal(three.length - 1, (one.length - 1) * 3);
  const pick = three.find((o) => o.label === "Opus 5.5 · Team 1")!;
  // The value carries the ids the server checks again (thread-run.ts modelNamed, accountNamed).
  assert.deepEqual(pick.value.split("\u0001"), ["opus", "team-1"]);
  assert.ok(runOptions(ENGINE_MODEL_INFO.codex, undefined).some((o) => o.label === "GPT-6.3 Astra"));
});

test("Details' folded queued line says why they wait once for all of them", () => {
  assert.equal(queuedWhy(["Queued · 4 of 9 running", "Queued · 4 of 9 running"]), "Start as soon as one ends");
  assert.equal(queuedWhy(["After Rates", "After Tax"]), "Start once what they wait on is done");
  assert.equal(queuedWhy(["Paused"]), "Paused");
  assert.equal(queuedWhy(["After Rates", "Queued · 4 of 4 running"]), "Start as the others end");
});

const view = (over: Partial<GroupView> = {}): GroupView => ({ tasks: [], budget: null, spent: 0, paused: false, auto: false, open: [], ended: null, order: [], sharing: [], ...over });
const task = (title: string, state: StripTask["state"], sid = title): StripTask => ({ title, does: "", after: [], owns: [], sid, state, spent: 0, files: 0 });
const combineAt = (seq: number, state: CombineView["state"], marks: CombineView["steps"][number]["mark"][]) =>
  ({ seq, ts: 0, actor: { id: "friday", name: "Friday", kind: "system" }, body: { type: "split.combine", view: { id: "c1", state, conflicts: [], message: "", branch: "b", steps: marks.map((mark) => ({ kind: "merge", mark })) } } }) as unknown as SessionEvent;

/** Arun, 2026-12-15: "same with this bringing in status.... needs to be dynamic and accurate and the split stopping too". */
test("the group's header says where the merge is from the server's live word, not a card a restart left behind", () => {
  const stale = [combineAt(5, "merging", ["done", "run", "wait"])];
  // The server says nothing is going (the card was left by a restart): nothing is shown as going.
  assert.equal(mergeNow(view({ bringing: null }), stale), null);
  // A server that doesn't say: the chat's newest card, with how far it got.
  assert.deepEqual(mergeNow(view(), stale), { state: "merging", merged: 1, of: 3 });
  // Its words follow each step.
  assert.equal(MERGE_WORDS.merging(1, 3).text, "Merging 2 of 3…");
  assert.equal(MERGE_WORDS.merging(0, 1).text, "Merging…");
  assert.equal(MERGE_WORDS.checking(3, 3).text, "Checking…");
  assert.equal(MERGE_WORDS.ready(3, 3).text, "Ready to commit");
  assert.equal(MERGE_WORDS.failed(3, 3).tone, "danger");
  assert.equal(mergeNow(view({ bringing: { state: "settling", merged: 1, of: 2 } }), [])!.state, "settling");
});

test("the ⋯ menu stops each working thread by its name, and all of them when more than one works", () => {
  const sent: Record<string, unknown>[] = [];
  const ctx = { me: { role: "owner" }, events: [] } as unknown as Ctx;
  const labels = (v: GroupView) => captainMenu(ctx, v, (c) => void sent.push(c)).flatMap((i) => (i && "label" in i ? [i.label] : []));
  const four = view({ tasks: [task("Alert reporting gaps", "running"), task("Pi monitor", "idle"), task("Pentest box", "done"), task("Detection gaps", "done")] });
  assert.deepEqual(labels(four), ["Start splits on their own while Away", "Ship when green: open a PR, fix its CI", "Stop Alert reporting gaps"]);
  const two = view({ tasks: [task("Rates", "running", "r1"), task("Tax", "running", "t1"), task("Docs", "done")] });
  assert.deepEqual(labels(two), ["Start splits on their own while Away", "Ship when green: open a PR, fix its CI", "Stop Rates", "Stop Tax", "Stop all 2"]);
  const items = captainMenu(ctx, two, (c) => void sent.push(c));
  for (const i of items) if (i && "label" in i && i.label === "Stop Tax") i.onSelect();
  assert.deepEqual(sent.at(-1), { type: "split.act", action: "stopall", sid: "t1" });
  assert.deepEqual(labels(view({ tasks: [task("Docs", "done")] })), ["Start splits on their own while Away", "Ship when green: open a PR, fix its CI"], "nothing working, nothing to stop");
  const viewer = { me: { role: "viewer" }, events: [] } as unknown as Ctx;
  assert.equal(captainMenu(viewer, two, () => {}).filter((i) => i && "label" in i).length, 0);
});

/** Arun, 2026-12-15, mock A: the agents' talk leads with what it is and how it came out. */
test("a folded message reads its kind, the thread it is about and its result; plain talk stays as it was", () => {
  const ok = talkHead('Overlap check with "Detection gaps (run 2)", which has finished. Your changes and its changes fit together: different functions.');
  assert.deepEqual([ok.kind, ok.about, ok.result], ["Overlap check", "Detection gaps (run 2)", { text: "No conflict", tone: "success" }]);
  assert.match(ok.rest, /^Your changes/);
  const clash = talkHead("Both changed cart.js: keep yours for the totals and settle the rounding with “Rates”.");
  assert.deepEqual([clash.kind, clash.about, clash.result?.text], ["Overlap check", "Rates", "To settle"]);
  const plain = talkHead("Added the UDP scan rule and its test.");
  assert.deepEqual([plain.kind, plain.about, plain.result], [null, null, null]);
  assert.equal(plain.rest, "Added the UDP scan rule and its test.");
});

const ev = (seq: number, ts: number, body: unknown, kind = "agent") => ({ seq, ts, actor: { id: "a", name: "Claude Code", kind }, body }) as unknown as SessionEvent;
test("closes made together are one card, a row each with where its work went; the person's words between start another", () => {
  const events = [
    ev(1, 0, { type: "split.combine", view: { id: "c", state: "done", sha: "4d562e663abc", steps: [{ kind: "merge", mark: "done", thread: { sid: "b1", title: "Brain", branch: "" } }], conflicts: [], message: "", branch: "x" } }),
    ev(2, 1000, { type: "group.update", sid: "p1", title: "Pi monitor", files: 0, state: "done", text: "" }),
    ev(3, 60_000, { type: "thread.managed", sid: "b1", title: "Brain", fromName: "Claude Code", action: "closed", note: "its branch friday/brain-a0e2 stays" }),
    ev(4, 61_000, { type: "thread.managed", sid: "g1", title: "Gate", fromName: "Claude Code", action: "closed" }),
    ev(5, 62_000, { type: "thread.managed", sid: "p1", title: "Pi monitor", fromName: "Claude Code", action: "closed" }),
    ev(6, 70_000, { type: "instruction", text: "and close the last one" }, "human"),
    ev(7, 80_000, { type: "thread.managed", sid: "d1", title: "Docs", fromName: "Claude Code", action: "closed" }),
  ];
  const run = closedRun(events, 3);
  assert.deepEqual(run.map((r) => [r.title, r.how, r.sha ?? r.branch ?? ""]), [["Brain", "brought", "4d562e6"], ["Gate", "in", ""], ["Pi monitor", "none", ""]]);
  assert.equal(run[0]!.branch, "friday/brain-a0e2");
  assert.deepEqual(closedRun(events, 4), [], "drawn by the first of them");
  assert.deepEqual(closedRun(events, 7).map((r) => r.title), ["Docs"], "after the person spoke, a card of its own");
});
