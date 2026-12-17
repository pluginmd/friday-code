// Spec 31 phase 3: groups of linked threads (src/groups.ts), each rule as a test: the task list and its waits, three at once, the
// budget's pause at 80%, what the watcher raises (once each, never a nudge to a finished task), the escalation ladder, the merge
// order and the end check from checks that actually ran.
import assert from "node:assert/strict";
import test from "node:test";
import { ENDED_QUIET_MS, isReport, overlaps, REPORT_MAX, stallActs, stallWords, budgetState, childBrief, clashes, endCheckOf, settleText, endWords, groupOf, ladder, mergeOrder, owned, parentAskText, retryText, runningRoom, startable, waitingWord, wakeNeeded, wakeText, watchChild, type ChildFacts } from "../src/groups.js";
import { nudgeLabel } from "../src/nudge-label.js";
import type { TaskState } from "../src/orchestration.js";
import { possessive } from "../src/session/projection.js";
import { cleanSplit } from "../src/thread-split.js";
import type { SessionEvent } from "../src/types.js";

const friday = { id: "friday", name: "Friday", kind: "system" as const };
const evs = (bodies: object[]): SessionEvent[] => bodies.map((body, i) => ({ seq: i + 1, ts: 1000 + i, actor: friday, body }) as unknown as SessionEvent);

const THREE = [
  { title: "Rates", task: "Fetch rates", does: "Rates", owns: ["rates.js"] },
  { title: "Picker", task: "A picker", does: "Picker", owns: ["picker.js"] },
  { title: "Totals", task: "Totals in the currency", does: "Totals", owns: ["cart.js"], after: ["Rates"] },
];

test("a split's waits and owned files are kept clean: unknown names, itself and loops are dropped", () => {
  const s = cleanSplit([
    { title: "A", task: "a", after: ["B", "Nope", "A"], owns: ["src/a.ts", 3] },
    { title: "B", task: "b", after: ["A"] },
    { title: "C", task: "c", after: ["A"] },
  ])!;
  assert.deepEqual(s.find((t) => t.title === "C")?.after, ["A"]);
  assert.deepEqual(s.find((t) => t.title === "A")?.owns, ["src/a.ts"]);
  // A waits on B and B on A: one of them lets go, so both can start in turn.
  assert.ok(!s.find((t) => t.title === "A")?.after || !s.find((t) => t.title === "B")?.after);
});

test("the group is read from the parent's log: its tasks, their threads, the budget and what waits on the person", () => {
  const g = groupOf(
    evs([
      { type: "split.proposed", id: "s1", fromLane: "main", fromName: "Claude Code", threads: cleanSplit(THREE) },
      { type: "split.answered", id: "s1", answer: "start", budget: 5 },
      { type: "thread.started", sid: "t1", title: "Rates", tool: "claude", invite: "i", fromName: "Claude Code", split: "s1" },
      { type: "group.escalated", id: "e1", kind: "stuck", sid: "t1", title: "Rates", what: "quiet" },
      { type: "group.escalated", id: "e2", kind: "budget", title: "x", what: "80%" },
      { type: "group.answered", id: "e2", choice: "raise" },
      { type: "thread.started", sid: "t9", title: "Codex beside Shop", tool: "codex", invite: "i", fromName: "Claude Code" },
    ]),
  );
  assert.equal(g.budget, 5);
  assert.deepEqual(g.tasks.map((t) => [t.title, t.sid ?? null]), [["Rates", "t1"], ["Picker", null], ["Totals", null], ["Codex beside Shop", "t9"]]);
  assert.deepEqual(g.open.map((o) => o.id), ["e1"]);
});

test("a waiting task starts once what it waits on is done, four at once, never while the budget has paused new starts", () => {
  const base = evs([
    { type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: cleanSplit(THREE) },
    { type: "split.answered", id: "s1", answer: "start", budget: 5 },
  ]);
  let g = groupOf(base);
  const none = () => undefined;
  assert.deepEqual(startable(g, none).map((t) => t.title), ["Rates", "Picker"], "Totals waits on Rates");
  assert.equal(waitingWord(g, g.tasks[2]!, none), "After Rates");
  g = groupOf([...base, ...evs([{ type: "thread.started", sid: "r", title: "Rates", tool: "claude", invite: "", fromName: "C", split: "s1" }]).map((e) => ({ ...e, seq: e.seq + 10 }))]);
  const st = (s: Record<string, TaskState>) => (sid: string) => s[sid];
  assert.deepEqual(startable(g, st({ r: "running" })).map((t) => t.title), ["Picker"]);
  assert.deepEqual(startable(g, st({ r: "done-unchecked" })).map((t) => t.title), ["Picker", "Totals"]);
  g.paused = { spent: 4, budget: 5, seq: 1 };
  assert.deepEqual(startable(g, st({ r: "done" })), [], "paused at 80%: nothing new starts");
  assert.equal(waitingWord(g, g.tasks[1]!, none), "Paused");
  // A whole split at once (four, Arun 2026-12-14: "make the thread setup faster"); a fifth, from a second split, waits its turn.
  const four = groupOf(evs([{ type: "split.proposed", id: "s", fromLane: "main", fromName: "C", threads: cleanSplit([1, 2, 3, 4].map((i) => ({ title: `T${i}`, task: "x" }))) }, { type: "split.answered", id: "s", answer: "start" }]));
  assert.equal(startable(four, none).length, 4);
  // Sized to the computer (Arun, 2026-12-14: "why are threads being queued"): a second split starts beside the first when there's room.
  const two = groupOf(evs([
    { type: "split.proposed", id: "a", fromLane: "main", fromName: "C", threads: cleanSplit([1, 2, 3, 4].map((i) => ({ title: `A${i}`, task: "x" }))) },
    { type: "split.answered", id: "a", answer: "start" },
    { type: "split.proposed", id: "b", fromLane: "main", fromName: "C", threads: cleanSplit([1, 2, 3, 4].map((i) => ({ title: `B${i}`, task: "x" }))) },
    { type: "split.answered", id: "b", answer: "start" },
  ]));
  assert.equal(startable(two, none).length, 4, "the old four by default");
  assert.equal(startable(two, none, 9).length, 8, "both splits at once with room for nine");
  assert.match(waitingWord(two, two.tasks[5]!, none), /^Queued · \d+ of 4 running$/);
  assert.equal(runningRoom(36, 18), 9);
  assert.equal(runningRoom(8, 8), 4, "never fewer than a whole split");
  assert.equal(runningRoom(128, 32), 12, "twelve at most");
  assert.equal(runningRoom(64, 6), 6, "no more than the cores");
  // Idle after a turn ended (it ended on "want me to…?") runs nothing: it holds no room, so the queue moves (Arun, 2026-12-14:
  // "start the other threads get them out of queue"). Idle before its first turn (just opened) still holds one.
  const full = groupOf(evs([
    { type: "split.proposed", id: "a", fromLane: "main", fromName: "C", threads: cleanSplit([1, 2, 3, 4].map((i) => ({ title: `A${i}`, task: "x" }))) },
    { type: "split.answered", id: "a", answer: "start" },
    { type: "split.proposed", id: "b", fromLane: "main", fromName: "C", threads: cleanSplit([{ title: "A5", task: "x" }]) },
    { type: "split.answered", id: "b", answer: "start" },
    ...[1, 2, 3, 4].map((i) => ({ type: "thread.started" as const, sid: `a${i}`, title: `A${i}`, tool: "claude" as const, invite: "", fromName: "C", split: "a" })),
  ]));
  const idle = () => "idle" as TaskState;
  assert.equal(startable(full, idle).length, 0, "four just opened hold all four");
  assert.deepEqual(startable(full, idle, 4, () => true).map((t) => t.title), ["A5"], "four ended on an open line hold none");
  assert.equal(waitingWord(full, full.tasks[4]!, idle, 4, (s) => s !== "a1"), "Queued · 1 of 4 running");
});

test("a linked thread renamed is called its new name in the group, and a wait on it follows (Arun, 2026-12-14)", () => {
  const g = groupOf(
    evs([
      { type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: cleanSplit(THREE) },
      { type: "split.answered", id: "s1", answer: "start", budget: 5 },
      { type: "thread.started", sid: "r", title: "Rates", tool: "claude", invite: "", fromName: "C", split: "s1" },
      { type: "thread.started", sid: "t9", title: "Claude Code beside Fork of Shop", tool: "claude", invite: "", fromName: "C" },
      { type: "thread.renamed", sid: "t9", title: "Say hello in the footer" },
      { type: "thread.renamed", sid: "r", title: "Exchange rates" },
      { type: "thread.renamed", sid: "nobody", title: "Ignored" },
    ]),
  );
  assert.deepEqual(g.tasks.map((t) => t.title), ["Exchange rates", "Picker", "Totals", "Say hello in the footer"]);
  assert.deepEqual(g.tasks.find((t) => t.title === "Totals")?.after, ["Exchange rates"], "Totals still waits on it");
});

test("the budget pauses new starts at 80% of the amount chosen, and only with one", () => {
  assert.deepEqual(budgetState(3.9, 5), { share: 0.78, pause: false });
  assert.equal(budgetState(4, 5).pause, true);
  assert.equal(budgetState(400, null).pause, false, "no budget, no pause (a group from before budgets)");
});

const facts = (o: Partial<ChildFacts>): ChildFacts => ({ sid: "t1", title: "Rates", state: "running", lastAt: 0, changed: [], ...o });

test("the watcher notes an end once, raises a quiet or stuck thread once, and never sends a finished one anything else", () => {
  const g = groupOf(evs([{ type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: cleanSplit(THREE) }, { type: "split.answered", id: "s1", answer: "start" }, { type: "thread.started", sid: "t1", title: "Rates", tool: "claude", invite: "", fromName: "C", split: "s1" }]));
  const now = 100 * 60_000;
  assert.deepEqual(watchChild(facts({ state: "done", endSeq: 7, lastAt: 0 }), g, now), [{ kind: "finished", endSeq: 7 }], "done: its end, and nothing about being quiet");
  g.watched.push({ sid: "t1", kind: "finished", endSeq: 7, seq: 9, ts: now });
  assert.deepEqual(watchChild(facts({ state: "done", endSeq: 7 }), g, now + 3_600_000), [], "the same end is said once, and a finished task is never nudged");
  assert.deepEqual(watchChild(facts({ state: "idle", lastAt: now - 16 * 60_000 }), g, now), [{ kind: "quiet", since: now - 16 * 60_000 }]);
  assert.deepEqual(watchChild(facts({ state: "running", runAt: now - 41 * 60_000 }), g, now), [{ kind: "stuck", since: now - 41 * 60_000 }]);
  assert.deepEqual(watchChild(facts({ state: "running", runAt: now - 41 * 60_000, changeAt: now - 5 * 60_000 }), g, now), [], "a file changed lately: it is moving");
  g.watched.push({ sid: "t1", kind: "stuck", seq: 10, ts: now });
  assert.deepEqual(watchChild(facts({ state: "running", runAt: now - 41 * 60_000 }), g, now + 60_000), [], "raised once since it last moved");
});

test("a file one thread changes that another owns is a crossover, raised once per file", () => {
  const g = groupOf(evs([{ type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: cleanSplit(THREE) }, { type: "split.answered", id: "s1", answer: "start" }, { type: "thread.started", sid: "t1", title: "Rates", tool: "claude", invite: "", fromName: "C", split: "s1" }]));
  const acts = watchChild(facts({ changed: ["rates.js", "cart.js"] }), g, 0);
  assert.deepEqual(acts, [{ kind: "crossover", file: "cart.js", owner: "Totals" }]);
  g.watched.push({ sid: "t1", kind: "crossover", detail: "cart.js", seq: 1, ts: 0 });
  assert.deepEqual(watchChild(facts({ changed: ["cart.js"] }), g, 0), []);
  assert.ok(owned("src/ui/a.tsx", ["src/ui/"]) && owned("src/x.test.ts", ["src/*.test.ts"]) && owned("a/b/c.ts", ["a/**"]) && !owned("src/ui2/a.tsx", ["src/ui"]));
});

test("a crossover wakes the parent's agent only when the owner changed the file too and one of the two still works, once per file", () => {
  const g = groupOf(evs([{ type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: cleanSplit(THREE) }, { type: "split.answered", id: "s1", answer: "start" }, { type: "thread.started", sid: "t1", title: "Rates", tool: "claude", invite: "", fromName: "C", split: "s1" }, { type: "thread.started", sid: "t3", title: "Totals", tool: "claude", invite: "", fromName: "C", split: "s1" }]));
  g.watched.push({ sid: "t1", kind: "crossover", detail: "cart.js", seq: 9, ts: 0 });
  const kid = (o: Record<string, { state: TaskState; changed: string[] }>) => (sid: string) => o[sid];
  // Only Rates changed it: a quiet line, nothing to settle.
  assert.deepEqual(clashes(g, kid({ t1: { state: "done", changed: ["cart.js"] }, t3: { state: "running", changed: [] } })), []);
  // Both changed it, both finished: settled when they're brought together.
  assert.deepEqual(clashes(g, kid({ t1: { state: "done", changed: ["cart.js"] }, t3: { state: "done", changed: ["cart.js"] } })), []);
  // Both changed it and Totals still works: the parent can still tell it.
  const c = clashes(g, kid({ t1: { state: "done", changed: ["cart.js"] }, t3: { state: "running", changed: ["cart.js"] } }));
  assert.deepEqual(c, [{ file: "cart.js", by: { sid: "t1", title: "Rates" }, owner: { sid: "t3", title: "Totals" }, working: ["Totals"] }]);
  assert.equal(nudgeLabel(settleText(c)), 'Friday asked it how cart.js fits: "Rates" and "Totals" both changed it');
  g.watched.push({ sid: "t1", kind: "settle", detail: "cart.js", seq: 10, ts: 0 });
  assert.deepEqual(clashes(g, kid({ t1: { state: "done", changed: ["cart.js"] }, t3: { state: "running", changed: ["cart.js"] } })), [], "once per file");
});

test("a failed check climbs once each: the thread itself, then the parent's agent, then the person", () => {
  assert.deepEqual([1, 2, 3, 4].map(ladder), ["retry", "parent", "person", "person"]);
});

test("threads are merged in dependency order, then smallest change first", () => {
  const order = mergeOrder([
    { sid: "big", title: "Totals", after: ["Rates"], size: 10 },
    { sid: "rates", title: "Rates", after: [], size: 400 },
    { sid: "small", title: "Picker", after: [], size: 5 },
  ]);
  assert.deepEqual(order, ["small", "rates", "big"]);
});

test("the end check says what actually ran: Friday's verdict, a repo check, Friday's own group check, or nothing", () => {
  const e = evs([
    { type: "run.ended", outcome: "done" },
    { type: "proof.verdict", run: 1, root: 1, try: 1, phase: "verified", claims: 1, stages: [], checks: [{ kind: "tests", command: "npm test", by: "agent", ok: true, ran: true, tail: "" }], files: [], notChecked: [], where: "x", started: 0 },
  ]);
  assert.deepEqual(endCheckOf(e, 1), { by: "agent", ok: true, command: "npm test", note: "npm test passed" });
  assert.deepEqual(endCheckOf(evs([{ type: "run.ended", outcome: "done" }]), 1), { by: "none", ok: null, note: "Checked when brought together" });
  assert.equal(endCheckOf(evs([{ type: "run.ended", outcome: "done" }]), 1, { ok: false, command: "npm test", note: "npm test failed" }).ok, false);
  assert.deepEqual(endWords([{ sid: "a", title: "A", state: "done", check: { by: "agent", ok: true, note: "" }, files: 1 }, { sid: "b", title: "B", state: "done", check: { by: "none", ok: null, note: "" }, files: 1 }]), { text: "1 checked, 1 when brought together", tone: "none" });
});

test("a child is told what it owns and what the others own; the parent is woken with each end in a line, capped", () => {
  const s = cleanSplit(THREE)!;
  const brief = childBrief(s[2]!, s, { title: "Checkout", asker: "Claude Code", sid: "p" });
  assert.match(brief, /You own: cart\.js\. Other linked threads own: Rates: rates\.js; Picker: picker\.js/);
  assert.match(brief, /\(Started by Claude Code from "Checkout"\./, "how a thread knows its parent (linkedSids) is kept");
  const woke = wakeText([{ title: "Rates", state: "done", files: 2, said: "x".repeat(5000), check: "npm test passed" }], 1);
  assert.ok(woke.length < 2200, `capped: ${woke.length}`);
  assert.match(woke, /"Rates" finished, 2 files, npm test passed/);
  assert.match(woke, /1 other linked thread is still going/);
});

test("names: your own tool is never \"You's\"", () => {
  assert.equal(possessive("You"), "Your");
  assert.equal(possessive("Arun"), "Arun's");
  assert.equal(possessive("James"), "James'");
});

// ── Shared worktrees: file claims and per-thread commits (Arun's go, 2026-12-14) ───────────────────────────────────────────────
import { GroupWatch, ownFiles } from "../src/group-run.js";
import { claimText, editedPaths } from "../src/groups.js";
import type { SessionState } from "../src/session/projection.js";

const shState = (id: string, title: string, wrote: string[], changed: string[]): SessionState =>
  ({ id, title, ownerId: "u", options: { webSearch: false }, engines: { main: { tool: "claude", cwd: "/r" } }, lanes: [], diffs: { main: { files: changed.map((p) => ({ path: p, additions: 1, deletions: 0 })) } }, wrote: { main: wrote }, run: { status: "idle" }, laneRuns: {} }) as unknown as SessionState;

test("an edit step names its file as the log keeps it; a thread's own files are only those it wrote itself", () => {
  assert.deepEqual(editedPaths([{ name: "edit", arguments: JSON.stringify({ path: "/r/src/cart.js" }) }, { name: "read", arguments: "{}" }, { name: "write", arguments: JSON.stringify({ path: "notes.md" }) }], "/r"), ["src/cart.js", "notes.md"]);
  // Two threads in one worktree: the folder's change is both of theirs; each commits only what it wrote.
  const rates = shState("a", "Rates", ["/r/rates.js"], ["rates.js", "picker.js"]);
  assert.deepEqual(ownFiles(rates, "main"), ["rates.js"]);
  assert.match(claimText("cart.js", "Totals"), /cart\.js is being changed by the linked thread "Totals".*Wait for it, or work elsewhere/);
});

test("a thread going to change a file another thread in its worktree changed and hasn't committed is told once, then told plainly to leave it (never the person)", async () => {
  const told: { sid: string; text: string }[] = [];
  const kept: { sid: string; body: { type: string } }[] = [];
  const rootEvents = evs([
    { type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: cleanSplit([{ title: "Rates", task: "r" }, { title: "Totals", task: "t" }]) },
    { type: "split.answered", id: "s1", answer: "start", shared: true },
    { type: "thread.started", sid: "rates", title: "Rates", tool: "claude", invite: "", fromName: "C", split: "s1", shared: true },
    { type: "thread.started", sid: "totals", title: "Totals", tool: "claude", invite: "", fromName: "C", split: "s1", shared: true },
  ]);
  const states: Record<string, SessionState> = {
    root: shState("root", "Checkout", [], []),
    rates: { ...shState("rates", "Rates", [], []), options: { parent: "root" } } as unknown as SessionState,
    totals: { ...shState("totals", "Totals", ["/r/cart.js"], ["cart.js"]), options: { parent: "root" } } as unknown as SessionState,
  };
  const w = new GroupWatch({
    state: async (sid) => states[sid]!,
    events: async (sid) => (sid === "root" ? [...rootEvents, ...kept.filter((k) => k.sid === "root").map((k, i) => ({ seq: 100 + i, ts: 0, actor: friday, body: k.body }) as unknown as SessionEvent)] : []),
    append: async (sid, body) => (kept.push({ sid, body }), { ok: true }),
    instruct: async (sid, _lane, text) => (told.push({ sid, text }), true),
    open: async () => "",
    stop: async () => {},
    away: async () => false,
    autoOn: async () => false,
    setAuto: async () => {},
    startSplit: async () => {},
    otherTool: async () => null,
    waits: { claim: 1 },
  });
  const edit = { body: { type: "agent.message" as const, text: "", toolCalls: [{ id: "1", name: "edit", arguments: JSON.stringify({ path: "/r/cart.js" }) }] } };
  await (w as unknown as { claim: (s: string, e: typeof edit) => Promise<void> }).claim("rates", edit);
  assert.equal(told.length, 1);
  assert.match(told[0]!.text, /cart\.js is being changed by the linked thread "Totals"/);
  await (w as unknown as { claim: (s: string, e: typeof edit) => Promise<void> }).claim("rates", edit);
  assert.equal(told.length, 2, "told again, plainly");
  assert.match(told[1]!.text, /Leave cart\.js to "Totals" and finish the rest/);
  assert.ok(!kept.some((k) => k.body.type === "group.escalated"), "the person is never asked (Arun, 2026-12-14: fully autonomous)");
  // Its own file, or one nobody else holds: nothing said.
  told.length = 0;
  await (w as unknown as { claim: (s: string, e: typeof edit) => Promise<void> }).claim("rates", { body: { ...edit.body, toolCalls: [{ id: "2", name: "edit", arguments: JSON.stringify({ path: "/r/rates.js" }) }] } });
  assert.equal(told.length, 0);
  w.stopAll();
});

test("a split proposed while the person is Away starts by itself only where the project allows it, with no budget to wait on", async () => {
  const started: string[] = [];
  const mk = (away: boolean, auto: boolean, events: SessionEvent[]) =>
    new GroupWatch({
      state: async () => ({ id: "p", options: {} }) as unknown as SessionState,
      events: async () => events,
      append: async () => ({ ok: true }),
      instruct: async () => true,
      open: async () => "",
      stop: async () => {},
      away: async () => away,
      autoOn: async () => auto,
      setAuto: async () => {},
      startSplit: async (_p, id) => void started.push(id),
      otherTool: async () => null,
    });
  // Linked threads have no budget since 504f5e8f5: a split started with none, as every one is now, doesn't hold the next one back.
  const before = evs([{ type: "split.answered", id: "s0", answer: "start" }]);
  const auto = (w: GroupWatch) => (w as unknown as { auto: (p: string, id: string) => Promise<void> }).auto("p", "s1");
  await auto(mk(false, true, before));
  await auto(mk(true, false, before));
  assert.deepEqual(started, [], "here, or switched off: it waits for the person");
  await auto(mk(true, true, before));
  assert.deepEqual(started, ["s1"]);
  await auto(mk(true, true, evs([{ type: "split.answered", id: "s0", answer: "start" }, { type: "group.paused", spent: 1, budget: 1 }])));
  assert.deepEqual(started, ["s1"], "a paused group starts nothing new");
});

test("the parent's agent is woken only with something to do: one stopped short or waiting on a question", () => {
  assert.equal(wakeNeeded([{ state: "done" }], 2), false, "one finished while others still go: the Update card says it");
  assert.equal(wakeNeeded([{ state: "done-unchecked" }, { state: "done" }], 1), false);
  assert.equal(wakeNeeded([{ state: "done" }], 0), false, "the last one: the End check card says it");
  assert.equal(wakeNeeded([{ state: "blocked" }], 2), true);
  assert.equal(wakeNeeded([{ state: "cut" }], 1), true);
  assert.equal(wakeNeeded([], 0), false);
});

test("the group's counts add up to its number of linked threads: an ask about a thread is counted once, an ask about none not at all", async () => {
  const { groupCounts } = await import("../src/client/group-counts.js");
  const tasks = [
    { sid: "a", state: "failed-check" as const, files: 1, spent: 0.1, ended: true },
    { sid: "b", state: "idle" as const, files: 0, spent: 0, ended: true },
  ];
  const c = groupCounts(tasks, [{ sid: "a" }, { sid: "b" }, {}]);
  assert.equal(c.needs + c.working + c.done + c.queued + c.idle, tasks.length);
  assert.deepEqual(c, { needs: 2, working: 0, done: 0, queued: 0, idle: 0 });
  const d = groupCounts([{ state: "waiting" as const, files: 0, spent: 0 }, { sid: "x", state: "running" as const, files: 0, spent: 0 }, { sid: "y", state: "done" as const, files: 2, spent: 1 }, { sid: "z", state: "cut" as const, files: 0, spent: 0, ended: true }], []);
  assert.deepEqual(d, { needs: 0, working: 1, done: 1, queued: 1, idle: 1 });
});

test("an edit is read from the worktree's top under either spelling of it: as given, or with links resolved (/var and /private/var)", async () => {
  const { editedPaths, relTo } = await import("../src/groups.js");
  const roots = ["/var/folders/x/scratch", "/private/var/folders/x/scratch"];
  assert.equal(relTo(roots, "/private/var/folders/x/scratch/cart.js"), "cart.js");
  assert.equal(relTo(roots, "/var/folders/x/scratch/src/a.ts"), "src/a.ts");
  assert.equal(relTo("C:\\work\\shop", "C:\\work\\shop\\cart.js"), "cart.js", "Windows");
  assert.deepEqual(editedPaths([{ name: "Write", arguments: JSON.stringify({ file_path: "/private/var/folders/x/scratch/cart.js" }) }], roots), ["cart.js"]);
});

test("what Friday tells a parent about its linked threads reads as what it was about in the chat's one line, never a bare note", () => {
  assert.equal(nudgeLabel(parentAskText("crossover", { title: "Rates", sid: "k1", detail: 'cart.js, which "Totals" owns' })), 'Friday told it "Rates" changed cart.js');
  assert.equal(nudgeLabel(parentAskText("failed", { title: "Flaky export", sid: "k2", detail: "npm test" })), 'Friday asked it for a hint: "Flaky export" failed its checks twice');
  assert.equal(nudgeLabel(retryText("npm test", "1 failing")), "Friday sent back a check that failed");
  assert.equal(nudgeLabel(wakeText([{ title: "Rates", state: "done", files: 2, said: "Done.", check: "" }], 0)), "Friday told it a linked thread ended");
  assert.equal(nudgeLabel("[Friday] The person started the linked threads: \"Rates\" [id k1]."), "Friday told it the linked threads started");
  assert.equal(nudgeLabel('[Friday] Bringing the threads together, cart.js conflicts: "Rates" (already in)'), "Friday asked it to settle cart.js");
});

test("the groups the watcher knew are looked at again after a restart, and kept as each is found", async () => {
  const looked: string[] = [];
  const kept = new Set<string>(["p"]);
  const groupEvents = evs([
    { type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: cleanSplit([{ title: "Rates", task: "r" }]) },
    { type: "split.answered", id: "s1", answer: "start" },
  ]);
  const w = new GroupWatch({
    state: async (sid) => ({ id: sid, title: "Checkout", ownerId: "u", options: { kind: "code", oneAgent: true }, engines: { main: { tool: "claude", cwd: "/r" } }, lanes: [], diffs: {}, run: { status: "idle" }, laneRuns: {} }) as unknown as SessionState,
    events: async (sid) => (looked.push(sid), sid === "p" || sid === "q" ? groupEvents : []),
    append: async () => ({ ok: true }),
    instruct: async () => true,
    open: async () => "",
    stop: async () => {},
    away: async () => false,
    autoOn: async () => false,
    setAuto: async () => {},
    startSplit: async () => {},
    otherTool: async () => null,
    keep: { add: async (sid) => void kept.add(sid), drop: async (sid) => void kept.delete(sid), all: async () => [...kept] },
    waits: { recall: 1 },
  });
  w.start();
  for (let i = 0; i < 50 && !looked.includes("p"); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(looked.includes("p"), "a group from before the restart is looked at with nobody opening it");
  await w.view("q");
  assert.ok(kept.has("q"), "a group found now is kept for the next restart");
  w.stopAll();
});

// The edai400 fork (Arun, 2026-12-15: "it is not accurate at all and it is bugged"): four linked threads deleted from the sidebar
// stayed in the group as "Working" and still owned their files, so a sibling's every file was a line in the chat.
test("a linked thread whose session is gone leaves the group once: not listed, and its files no longer owned", async () => {
  const kept: { sid: string; body: SessionEvent["body"] }[] = [];
  const base = evs([
    { type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: cleanSplit([{ title: "Network", task: "n" }, { title: "Host", task: "h" }])!.map((t) => (t.title === "Network" ? { ...t, owns: ["server/"] } : t)) },
    { type: "split.answered", id: "s1", answer: "start" },
    { type: "thread.started", sid: "net", title: "Network", tool: "claude", invite: "", fromName: "C", split: "s1" },
    { type: "thread.started", sid: "host", title: "Host", tool: "claude", invite: "", fromName: "C", split: "s1" },
  ]);
  const all = () => [...base, ...kept.filter((k) => k.sid === "p").map((k, i) => ({ seq: 100 + i, ts: 0, actor: friday, body: k.body }) as unknown as SessionEvent)];
  const states: Record<string, SessionState> = {
    p: { ...shState("p", "Fork", [], []), options: { kind: "code", oneAgent: true } } as unknown as SessionState,
    host: { ...shState("host", "Host", [], ["server/index.js"]), options: { parent: "p" }, approvals: {}, asks: {}, openQuestions: {} } as unknown as SessionState,
  };
  const w = new GroupWatch({
    state: async (sid) => states[sid] ?? shState(sid, "", [], []),
    events: async (sid) => (sid === "p" ? all() : []),
    gone: async (sid) => !states[sid],
    append: async (sid, body) => (kept.push({ sid, body }), { ok: true }),
    instruct: async () => true,
    open: async () => "",
    stop: async () => {},
    away: async () => false,
    autoOn: async () => false,
    setAuto: async () => {},
    startSplit: async () => {},
    otherTool: async () => null,
  });
  const v = await w.view("p");
  assert.deepEqual(v.tasks.map((t) => t.title), ["Host"], "the deleted one isn't listed");
  assert.deepEqual(kept.filter((k) => k.body.type === "thread.unlinked").map((k) => k.body), [{ type: "thread.unlinked", sid: "net", title: "Network" }]);
  await w.view("p");
  assert.equal(kept.filter((k) => k.body.type === "thread.unlinked").length, 1, "unlinked once");
  const host: ChildFacts = { sid: "host", title: "Host", state: "running", changed: ["server/index.js"], lastAt: Date.now() };
  assert.equal(watchChild(host, groupOf(base), Date.now()).filter((a) => a.kind === "crossover").length, 1, "before: Network owned it");
  assert.deepEqual(watchChild(host, groupOf(all()), Date.now()).filter((a) => a.kind === "crossover"), [], "after: a file the gone thread owned is nobody's now");
  w.stopAll();
});

// A stall says why, with the two answers that fit, and one that ended asking or leaving work is raised after a minute (Arun,
// 2026-12-14: "fix this logic and make it easier to understand").
test("a stall says why in plain words, with answers that fit, and an ended one is raised after a minute", () => {
  assert.match(stallWords("asked", "Totals", 3, "Done the cart.\nShould totals round per line or at the end?"), /asked something and is waiting for an answer: "Should totals round/);
  assert.match(stallWords("stopped", "Totals", 3, "First half is in; the rest still needs doing."), /stopped before it was done\. It said: "First half/);
  assert.equal(stallWords("silent", "Totals", 16, ""), `"Totals" hasn't done anything for 16 min.`);
  assert.deepEqual(stallActs("asked").map((a) => a.label), ["Let it decide", "Answer it"]);
  assert.deepEqual(stallActs("stopped").map((a) => a.label), ["Open it", "Keep it going"]);
  assert.deepEqual(stallActs(undefined).map((a) => a.label), ["Open it", "Try another tool"]);
  const g = groupOf(evs([]));
  const t0 = 1_000_000;
  const ended: ChildFacts = { sid: "c", title: "Totals", state: "idle", endSeq: 5, lastAt: t0, changed: [] };
  assert.equal(watchChild(ended, g, t0 + ENDED_QUIET_MS - 1).length, 0);
  assert.equal(watchChild(ended, g, t0 + ENDED_QUIET_MS + 1)[0]?.kind, "quiet");
  const never: ChildFacts = { sid: "c", title: "Totals", state: "idle", lastAt: t0, changed: [] };
  assert.equal(watchChild(never, g, t0 + ENDED_QUIET_MS + 1).length, 0);
});

// The checks research, recommendation 4: a linked thread is told the project's exact check commands and to say what came of them.
test("a thread's brief names the project's checks and asks for a line of what came of them; none named, nothing said", () => {
  const b = childBrief({ title: "Rates", task: "Cache the rates.", owns: [] }, [], { title: "Multi-currency", asker: "Claude Code", sid: "p" }, ["npx tsc --noEmit -p .", "npm test"]);
  // One big check when the threads come together (Arun, 2026-12-15): each thread runs only the tests its change touches.
  assert.match(b, /Before you finish, run only the tests your change touches and the type check/);
  assert.match(b, /Don't run the whole suite: it runs once, on everything together/);
  assert.match(b, /"Checks: <command> → passed"/);
  assert.match(b, /\(Started by Claude Code from "Multi-currency"\./, "the parent line stays last, word for word");
  assert.doesNotMatch(childBrief({ title: "Rates", task: "Cache the rates.", owns: [] }, [], { title: "M", asker: "C", sid: "p" }), /Before you finish/);
});

// Arun, 2026-12-15: "Pass audit results to the driver whole". A finished thread that changed no files and reported something wakes
// the parent's agent with the report whole, and a hint to turn it into follow-up threads; one with changes is still a capped line.
test("a report from a thread that changed nothing wakes the parent whole, with a hint to act on it", () => {
  const table = `| # | Finding |\n|---|---|\n${Array.from({ length: 80 }, (_, i) => `| ${i} | The menu at row ${i} wraps at 360px |`).join("\n")}`;
  const report = { title: "UX audit", state: "done-unchecked" as const, files: 0, said: table, check: "" };
  assert.ok(isReport(report));
  assert.equal(wakeNeeded([report], 0), true, "a report is worth a turn, unlike a plain finish");
  assert.equal(wakeNeeded([{ ...report, files: 3 }], 0), false);
  assert.equal(wakeNeeded([{ ...report, said: "" }], 0), false, "nothing said, nothing to act on");
  const t = wakeText([report, { title: "Rates", state: "done", files: 2, said: "x".repeat(4000), check: "" }], 0);
  assert.ok(t.includes("| 79 | The menu at row 79 wraps at 360px |"), "the whole table, not its first 1,500 characters");
  assert.match(t, /"UX audit" finished \(nothing ran to check it\) with a report and no file changes\. Its report, whole:/);
  assert.match(t, /becomes follow-up threads \(start_session/);
  assert.ok(!t.includes("x".repeat(1000)), "a thread with changes is still a capped line");
  assert.ok(wakeText([{ ...report, said: "y".repeat(REPORT_MAX + 5000) }], 0).length < REPORT_MAX + 2000, "a report has a ceiling too");
  assert.equal(nudgeLabel(t), "Friday told it a linked thread ended");
});

// Arun, 2026-12-15: "Flag two threads editing the same file, even without declared ownership".
test("two threads that changed the same file, owned by neither, are flagged once per file; owned, shared or noted files are not", () => {
  const g = groupOf(evs([
    { type: "thread.started", sid: "a", title: "Runner", tool: "claude", invite: "", fromName: "C" },
    { type: "thread.started", sid: "b", title: "Tests", tool: "codex", invite: "", fromName: "C" },
    { type: "thread.started", sid: "c", title: "Shared", tool: "claude", invite: "", fromName: "C", shared: true },
  ]));
  const kid = (o: Record<string, { state: TaskState; changed: string[] }>) => (sid: string) => o[sid];
  const both = kid({ a: { state: "running", changed: ["src/runner.ts", "src/a.ts"] }, b: { state: "done", changed: ["src/runner.ts"] }, c: { state: "running", changed: ["src/a.ts"] } });
  const c = overlaps(g, both);
  assert.deepEqual(c, [{ file: "src/runner.ts", by: { sid: "a", title: "Runner" }, owner: { sid: "b", title: "Tests" }, working: ["Runner"], overlap: true }]);
  const text = settleText(c);
  assert.match(text, /src\/runner\.ts: "Runner" \[id a\] and "Tests" \[id b\] both changed it\. Still working: "Runner"/);
  assert.equal(nudgeLabel(text), 'Friday asked it how src/runner.ts fits: "Runner" and "Tests" both changed it');
  // Both finished: still flagged (a quiet line); nobody working to tell.
  assert.deepEqual(overlaps(g, kid({ a: { state: "done", changed: ["src/runner.ts"] }, b: { state: "done", changed: ["src/runner.ts"] } }))[0]?.working, []);
  // Once per file.
  g.watched.push({ sid: "a", kind: "settle", detail: "src/runner.ts", seq: 9, ts: 0 });
  assert.deepEqual(overlaps(g, both), []);
  // A file a task owns is the crossover rule's, not this one's.
  const owner = groupOf(evs([{ type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: cleanSplit(THREE) }, { type: "split.answered", id: "s1", answer: "start" }, { type: "thread.started", sid: "t1", title: "Rates", tool: "claude", invite: "", fromName: "C", split: "s1" }, { type: "thread.started", sid: "t3", title: "Totals", tool: "claude", invite: "", fromName: "C", split: "s1" }]));
  const ownedFile = owner.tasks.find((t) => t.owns.length)!.owns[0]!;
  assert.deepEqual(overlaps(owner, kid({ t1: { state: "running", changed: [ownedFile] }, t3: { state: "running", changed: [ownedFile] } })), []);
});

test("once every linked thread is done, Friday brings in each with work of its own, in merge order, without waiting on the person", async () => {
  // Arun, 2026-12-15: "you will handle bringing them automatically no longer waiting on user".
  const { toBring } = await import("../src/group-run.js");
  const tasks = [{ sid: "a" }, { sid: "b" }, { sid: "c", shared: true }, { sid: "d" }];
  const rows = [{ sid: "a", files: 3 }, { sid: "b", files: 0 }, { sid: "c", files: 2 }, { sid: "d", files: 1 }];
  assert.deepEqual(toBring(tasks, rows, ["d", "a", "b", "c"]), ["d", "a"], "b changed nothing; c works in the parent's own folder");
  assert.deepEqual(toBring(tasks, [], ["a"]), []);
});

// ── The 2026-12-16 hunt: states the real logs said wrongly ──────────────────────────────────────────────────────────────────────────

test("a stall quotes what the thread said last, not its Checks line, and sees a question asked above it", async () => {
  const { lastLine } = await import("../src/groups.js");
  const said = "Run 1 is covered. Want me to watch run 2 as well?\n\nChecks: none run → no repo files changed.";
  assert.equal(lastLine(said), "Run 1 is covered. Want me to watch run 2 as well?");
  assert.match(stallWords("stopped", "Pi monitor", 2, "Baseline sent; the run hasn't started.\nChecks: none run."), /It said: "Baseline sent; the run hasn't started\."/);
  assert.equal(lastLine("Checks: none run."), "Checks: none run.", "only a Checks line: that one");
});

test("a thread whose record reads empty is never raised as quiet since 1970", () => {
  const g = groupOf(evs([{ type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: cleanSplit(THREE) }, { type: "split.answered", id: "s1", answer: "start" }, { type: "thread.started", sid: "t1", title: "Rates", tool: "claude", invite: "", fromName: "C", split: "s1" }]));
  // As 2026-12-15 22:30 had it: "hasn't done anything for 29956230 min".
  assert.deepEqual(watchChild(facts({ state: "idle", lastAt: 0 }), g, Date.now()), []);
});

test("crossovers and clashes are only with the thread's own split: an earlier split's owners are not raised", () => {
  const first = cleanSplit([{ title: "Router", task: "r", owns: ["server/router-*.js"] }, { title: "Network", task: "n", owns: ["server/api.js"] }])!;
  const second = cleanSplit([{ title: "API leftovers", task: "a", owns: ["server/api.js"] }, { title: "Router follow-up", task: "f", owns: ["server/router-client.js"] }])!;
  const g = groupOf(evs([
    { type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: first },
    { type: "split.answered", id: "s1", answer: "start" },
    { type: "thread.started", sid: "r1", title: "Router", tool: "claude", invite: "", fromName: "C", split: "s1" },
    { type: "thread.started", sid: "n1", title: "Network", tool: "claude", invite: "", fromName: "C", split: "s1" },
    { type: "split.proposed", id: "s2", fromLane: "main", fromName: "C", threads: second },
    { type: "split.answered", id: "s2", answer: "start" },
    { type: "thread.started", sid: "a2", title: "API leftovers", tool: "claude", invite: "", fromName: "C", split: "s2" },
    { type: "thread.started", sid: "f2", title: "Router follow-up", tool: "claude", invite: "", fromName: "C", split: "s2" },
  ]));
  const acts = watchChild(facts({ sid: "a2", title: "API leftovers", changed: ["server/api.js", "server/router-drift.js", "server/router-client.js"] }), g, 0);
  assert.deepEqual(acts, [{ kind: "crossover", file: "server/router-client.js", owner: "Router follow-up" }], "Router (split 1) owns router-drift.js, but not for this split");
  g.watched.push({ sid: "a2", kind: "crossover", detail: "server/router-client.js", seq: 50, ts: 0 });
  const kid = (sid: string) => ({ a2: { state: "running" as TaskState, changed: ["server/router-client.js"] }, f2: { state: "running" as TaskState, changed: ["server/router-client.js"] }, r1: { state: "done" as TaskState, changed: ["server/router-client.js"] } })[sid];
  assert.deepEqual(clashes(g, kid).map((c) => c.owner.title), ["Router follow-up"]);
});

test("a failed check reaches the thread with what failed, from a repo check or a contradicted claim too", async () => {
  const { failureOf } = await import("../src/groups.js");
  const repo = evs([{ type: "run.ended", outcome: "done" }, { type: "repo.checked", run: 1, command: "npm test", ok: false, output: "1 failing: parser quotes" }]);
  assert.deepEqual(failureOf(repo, 1), { command: "npm test", tail: "1 failing: parser quotes" });
  const claim = evs([{ type: "run.ended", outcome: "done" }, { type: "claim.checked", run: 1, claim: "all 42 tests pass", kind: "tests", verdict: "contradicted", command: "npm test" }]);
  assert.equal(failureOf(claim, 1).command, "npm test");
  assert.match(failureOf(claim, 1).tail, /all 42 tests pass/);
});

test("the parent hears that Friday brings the threads together, and that there is nothing to bring when none changed a file", () => {
  const end = [{ title: "Pi monitor", state: "cut" as TaskState, files: 0, said: "Stopped.", check: "" }];
  assert.match(wakeText(end, 0), /Friday brings their changes together/);
  assert.doesNotMatch(wakeText(end, 0), /the person brings/);
  assert.match(wakeText(end, 0, false), /None changed a file, so there is nothing to bring together/);
});

test("the end check says a thread that changed nothing changed nothing, never that it is checked when brought together", async () => {
  const { rowNote } = await import("../src/groups.js");
  const none = { by: "none" as const, ok: null, note: "Checked when brought together" };
  const row = (sid: string, files: number) => ({ sid, title: sid, state: "done" as TaskState, check: none, files });
  assert.equal(rowNote(row("a", 0)), "Changed no files");
  assert.equal(rowNote(row("b", 3)), "Checked when brought together");
  assert.equal(endWords([row("a", 0), row("b", 0)]).text, "None changed a file");
  assert.equal(endWords([row("a", 0), row("b", 2)]).text, "Checked once, when brought together, 1 changed nothing");
  assert.equal(endWords([row("b", 2)]).text, "Checked once, when brought together");
});

test("the same end check with nothing to bring in is not kept again", async () => {
  const { sameEnd } = await import("../src/group-run.js");
  const none = { by: "none" as const, ok: null, note: "Checked when brought together" };
  const rows = [{ sid: "m", title: "Pi monitor", state: "done-unchecked" as TaskState, check: none, files: 0 }];
  assert.ok(sameEnd({ rows, order: ["m"] }, rows.map((r) => ({ ...r })), ["m"]));
  assert.ok(!sameEnd({ rows, order: ["m"] }, [{ ...rows[0]!, files: 2 }], ["m"]), "it changed files since: kept again");
});

test("carry-ons are counted since the thread last finished: a monitor that finishes between stalls is never handed to its parent", async () => {
  const old = Date.now() - 3 * 3_600_000;
  const parentEvents = evs([
    { type: "split.proposed", id: "s1", fromLane: "main", fromName: "C", threads: cleanSplit([{ title: "Pi monitor", task: "watch the Pi" }]) },
    { type: "split.answered", id: "s1", answer: "start" },
    { type: "thread.started", sid: "mon", title: "Pi monitor", tool: "claude", invite: "", fromName: "C", split: "s1" },
    ...[1, 2, 3].map((n) => ({ type: "group.watch", sid: "mon", title: "Pi monitor", kind: "retried", detail: `carry on: stall ${n}` })),
    { type: "group.watch", sid: "mon", title: "Pi monitor", kind: "finished", endSeq: 2 },
  ]);
  const kid = [
    { seq: 1, ts: old, actor: friday, body: { type: "run.started", causedBy: 0 } },
    { seq: 2, ts: old + 1, actor: friday, body: { type: "agent.message", text: "Baseline sent. Should I start the watcher for run 2 now?", toolCalls: [] } },
    { seq: 3, ts: old + 2, actor: friday, body: { type: "run.ended", outcome: "done" } },
  ] as unknown as SessionEvent[];
  const told: string[] = [];
  const kept: SessionEvent["body"][] = [];
  const st = (sid: string, parent?: string) => ({ id: sid, title: sid, ownerId: "u", options: { kind: "code", oneAgent: true, ...(parent ? { parent } : {}) }, engines: { main: { tool: "claude", cwd: "/r" } }, lanes: [], diffs: {}, run: { status: "idle" }, laneRuns: {}, approvals: {}, asks: {}, openQuestions: {} }) as unknown as SessionState;
  const w = new GroupWatch({
    state: async (sid) => st(sid, sid === "mon" ? "p" : undefined),
    events: async (sid) => (sid === "p" ? [...parentEvents, ...kept.map((body, i) => ({ seq: 100 + i, ts: Date.now(), actor: friday, body }) as unknown as SessionEvent)] : kid),
    append: async (_sid, body) => (kept.push(body), { ok: true }),
    instruct: async (sid) => (told.push(sid), true),
    open: async () => "",
    stop: async () => {},
    away: async () => false,
    autoOn: async () => false,
    setAuto: async () => {},
    startSplit: async () => {},
    otherTool: async () => null,
  });
  await w.pass("p");
  w.stopAll();
  assert.deepEqual(told, ["mon"], "the monitor itself is told to carry on; its parent isn't told to finish it");
  assert.ok(!kept.some((b) => b.type === "group.watch" && b.kind === "woke"));
});
