// The Now line over a coding session's box (src/client/now-line.ts; Arun, 2026-12-16: "should feel really focused and refined"): the
// one live thing that matters most, worked out from what is live, nothing when nothing is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { nowEvent, nowLine, type NowFacts } from "../src/client/now-line.js";
import type { CombineView } from "../src/thread-split.js";
import type { SessionEvent } from "../src/types.js";

let seq = 0;
const ev = (body: unknown, ts = 0): SessionEvent => ({ seq: ++seq, ts, actor: { id: "friday", name: "Friday", kind: "system" }, body }) as unknown as SessionEvent;
const view = (state: CombineView["state"], marks: string[], extra: Partial<CombineView> = {}): CombineView => ({
  id: "c1",
  state,
  steps: [...marks.map((mark, i) => ({ kind: "merge" as const, mark: mark as never, thread: { sid: `t${i}`, title: `T${i}`, branch: "" } })), { kind: "checks", mark: "wait" }, { kind: "commit", mark: state === "ready" ? "ask" : "wait" }],
  conflicts: [],
  message: "",
  branch: "main",
  ...extra,
});
const facts = (events: SessionEvent[], o: Partial<NowFacts> = {}): NowFacts => ({ sid: "me", events, working: new Set<string>(), checking: new Map(), needs: () => false, now: 0, ...o });

test("nothing live, nothing shown", () => {
  assert.equal(nowLine(facts([])), null);
  assert.equal(nowLine(facts([ev({ type: "split.combine", view: view("done", ["done"]) })])), null);
  // Its linked threads all done.
  assert.equal(nowLine(facts([ev({ type: "thread.started", sid: "a", title: "A" })])), null);
});

test("bringing threads together: its step and its clock, from the first card of that merge; a skipped thread isn't counted", () => {
  const start = ev({ type: "split.combine", view: view("merging", ["run", "wait", "skip"]) }, 1_000);
  const n = nowLine(facts([start], { now: 43_000 }))!;
  assert.deepEqual(n, { text: "Bringing 2 threads together · merging 1 of 2 · 42s", tone: "live", seq: start.seq });
  const settling = ev({ type: "split.combine", view: view("settling", ["done", "run"], { conflicts: [{ file: "src/cart.js", line: 2, why: "", lines: [], settled: false }] }) }, 5_000);
  assert.equal(nowLine(facts([start, settling], { now: 188_000 }))!.text, "Bringing 2 threads together · settling a clash in cart.js · 3:07");
  const checking = ev({ type: "split.combine", view: view("checking", ["done", "done"]) });
  assert.equal(nowLine(facts([start, checking], { now: 3_601_000 }))!.text, "Bringing 2 threads together · checks running · 1:00:00");
  // Ready and waiting on the person's Commit: amber, said once.
  const ready = ev({ type: "split.combine", view: view("ready", ["done", "done"]) });
  assert.deepEqual(nowLine(facts([start, ready])), { text: "2 threads merged and checked · ready to commit", tone: "needs", seq: ready.seq });
});

test("a merge drawn inside the end check's card goes there when pressed", () => {
  const end = ev({ type: "group.ended" });
  const c = ev({ type: "split.combine", view: view("checking", ["done"]) });
  assert.equal(nowLine(facts([end, c]))!.seq, end.seq);
  assert.equal(nowLine(facts([end, c]))!.text.startsWith("Bringing 1 thread together"), true);
});

test("linked threads: how many work (or are checked), are done and need you; an unlinked one isn't counted", () => {
  const started = ["a", "b", "c", "d", "e"].map((sid) => ev({ type: "thread.started", sid, title: sid.toUpperCase() }));
  const gone = ev({ type: "thread.unlinked", sid: "e", title: "E" });
  const all = [...started, gone];
  const n = nowLine(facts(all, { working: new Set(["a", "b"]), checking: new Map([["c", { by: "friday" as const, since: 0, what: "npm test" }]]) }))!;
  assert.deepEqual(n, { text: "3 linked threads working · 1 done", tone: "live", seq: started.at(-1)!.seq });
  assert.equal(nowLine(facts(all, { working: new Set(["a"]), needs: (s) => s === "d" }))!.text, "1 linked thread working · 2 done · 1 needs you");
  assert.deepEqual(nowLine(facts(all, { needs: (s) => s === "d" })), { text: "1 linked thread needs you", tone: "needs", seq: started.at(-1)!.seq });
});

test("this thread's work being checked: Checking and its clock, with what runs", () => {
  const n = nowLine(facts([], { checking: new Map([["me", { by: "agent" as const, since: 0, what: "npm test" }]]), now: 42_000 }))!;
  assert.deepEqual(n, { text: "Checking · 0:42", tone: "live", title: "Running npm test" });
});

test("a merge going comes before linked threads; only the events it reads are kept for it", () => {
  const all = [ev({ type: "thread.started", sid: "a", title: "A" }), ev({ type: "split.combine", view: view("committing", ["done"]) })];
  assert.equal(nowLine(facts(all, { working: new Set(["a"]) }))!.text.split(" · ")[1], "committing");
  assert.deepEqual(
    [ev({ type: "run.started" }), ev({ type: "split.combine", view: view("done", []) }), ev({ type: "thread.started" }), ev({ type: "group.ended" }), ev({ type: "split.proposed" }), ev({ type: "instruction" })].map(nowEvent),
    [false, true, true, true, true, false],
  );
});
