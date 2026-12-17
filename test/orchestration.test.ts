import assert from "node:assert/strict";
import { test } from "node:test";
import { AgentMesh } from "../src/agent-mesh.js";
import { genUiTool } from "../src/gen-ui.js";
import { helperCounts, helperRunner } from "../src/helpers.js";
import { keepGoingNote, mayKeepGoing } from "../src/keep-going.js";
import { agentsOf, BACK_CHARS, capBack, checkRetriesSince, codeThread, finishedTask, mainReads, helperBrief, helperVerdict, leadOf, linkedSids, loneDriver, mayWrite, oldMultiLane, pickHelper, SOLO_TOOLS, taskState, writesHere } from "../src/orchestration.js";
import { groupBrief, type Group } from "../src/groups.js";
import { cleanHandoff } from "../src/session/core.js";
import { takeoverText, toolTakeover } from "../src/handoff.js";
import { group } from "../src/client/activity/fold.js";
import { codeTalkKind, talkLines } from "../src/client/code-talk.js";
import { turnsFor } from "../src/client/team-room.js";
import { MAX_NAPS, sleepMinutes } from "../src/team-selfrun.js";
import { project, type SessionState } from "../src/session/projection.js";
import { MAIN_LANE, type ActorRef, type EngineTool, type EventBody, type SessionEvent } from "../src/types.js";

/**
 * Spec 31, phases 1 and 2 (Arun, 2026-12-14): one driver per thread. A lone driver's tools, what comes back to it from others, who
 * may write to whom across threads, done read from the record, a swap rather than a second writer, helpers as cards, and agent talk
 * folded out of the chat. Each rule here is the one the spec's phase tests name.
 */

const ada: ActorRef = { id: "u-ada", name: "Ada", kind: "human" };
const tool: ActorRef = { id: "engine", name: "Claude Code", kind: "agent" };
const codex: ActorRef = { id: "engine", name: "Codex", kind: "agent" };
const friday: ActorRef = { id: "friday", name: "Friday", kind: "system" };
type Row = [ActorRef, EventBody, string?];
const log = (rows: Row[]): SessionEvent[] => rows.map(([actor, body, lane], i) => ({ seq: i + 1, ts: Date.now() - (rows.length - i) * 1000, actor, body, ...(lane && lane !== MAIN_LANE ? { lane } : {}) }) as SessionEvent);
const said = (text: string): EventBody => ({ type: "agent.message", text, toolCalls: [] });
const engine = (t: EngineTool, cwd = "/r/app"): EventBody => ({ type: "engine.attached", engine: { tool: t, hostId: ada.id, hostName: ada.name, cwd, mode: "full" } }) as EventBody;
const lane = (id: string, name: string): EventBody => ({ type: "lane.added", lane: { id, name, agent: null, control: { kind: "open" }, controlMode: "ask", trigger: { kind: "manual" } } }) as EventBody;
const base: Row[] = [
  [ada, { type: "session.created", title: "Fix the parser", ownerId: ada.id, ownerName: ada.name }],
  [ada, engine("claude")],
];
const finished: Row[] = [
  ...base,
  [ada, { type: "instruction", text: "Fix the quoted-field parser.", interrupt: false }],
  [tool, { type: "run.started", causedBy: 3 }],
  [tool, { type: "instructions.delivered", seqs: [3] }],
  [tool, said("Done. The parser handles quoted fields now and all 42 tests pass.")],
  [tool, { type: "run.ended", outcome: "done" }],
];
const at = (rows: Row[]): [SessionState, SessionEvent[]] => {
  const events = log(rows);
  return [project("s", events), events];
};

// ── F6: what comes back ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test("what comes back to a driver is capped at 1,500 characters, with where the rest is", () => {
  const long = `${"The parser was wrong in three places. ".repeat(80)}`;
  const back = capBack(long);
  assert.ok(back.length <= BACK_CHARS, `${back.length} characters`);
  assert.match(back, /more characters on its card in the chat\.\]$/);
  assert.equal(capBack("Short answer."), "Short answer.");
});

// ── F2: a lone driver's tools ───────────────────────────────────────────────────────────────────────────────────────────────────

const mesh = (events: SessionEvent[]) => {
  const store = { state: async () => project("s", events), events: async () => events } as never;
  const m = new AgentMesh(store, { wake: async () => {} } as never, async () => ({ ok: false, error: "" }));
  m.appTools = { call: async () => ({ output: "" }) };
  m.lessons = { call: async () => ({ output: "" }) };
  m.genUi = genUiTool(store);
  return m;
};
const size = (l: { tools: unknown[]; instructions: string }) => JSON.stringify(l.tools).length + l.instructions.length;

test("a lone driver is offered the 8 tools it uses and a short brief; a thread with helpers or another agent keeps the rest", async () => {
  const solo = log(base);
  assert.ok(loneDriver(project("s", solo), solo));
  const l = await mesh(solo).listingFor("s", true);
  const names = l.tools.map((t) => t.name);
  const core = names.filter((n) => (SOLO_TOOLS as readonly string[]).includes(n));
  assert.equal(core.length, 8, names.join(", "));
  assert.deepEqual(names.filter((n) => !(SOLO_TOOLS as readonly string[]).includes(n)), ["show_ui", "update_ui", "show"], "only what it shows the person on top, here");
  for (const gone of ["message_agent", "ask_agent", "post_tasks", "claim_files", "write_note", "message_session", "ask_session", "list_agents"]) assert.ok(!names.includes(gone), gone);
  assert.ok(!/several agents|list_agents|message_team/.test(l.instructions));

  const two = log([...base, [ada, lane("lc", "Codex")]]);
  assert.ok(!loneDriver(project("s", two), two));
  const full = await mesh(two).listingFor("s", true);
  assert.ok(full.tools.length > 30);
  // The number the spec asks for: what a lone driver's friday server costs each turn, before and after.
  console.log(`[orchestration] lone driver: ${full.tools.length} tools, ~${Math.round(size(full) / 4)} tokens before; ${l.tools.length} tools, ~${Math.round(size(l) / 4)} tokens after`);
  assert.ok(size(l) < size(full) * 0.55, "about half the listing, the cards' own words included");
  const core8 = l.tools.filter((t) => (SOLO_TOOLS as readonly string[]).includes(t.name));
  assert.ok(JSON.stringify(core8).length + 1959 < size(full) / 4, "the slim set itself, under a quarter");

  // A thread it started (or one that started it) is a group: not alone.
  const parent = log([...base, [tool, { type: "thread.started", sid: "kid", title: "Docs", tool: "claude", invite: "x", fromName: "Claude Code" }]]);
  assert.ok(!loneDriver(project("s", parent), parent));
  // A crew's room never is.
  const room = log([[ada, { type: "session.created", title: "Room", ownerId: ada.id, ownerName: ada.name, options: { team: true } } as EventBody]]);
  assert.equal(codeThread(project("s", room)), false);
});

// ── F5: across threads ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test("threads only write to their own group: parent, the threads it started, and their siblings", () => {
  const code = { options: { webSearch: false } } as SessionState;
  const parent = log([...base, [tool, { type: "thread.started", sid: "kid-a", title: "A", tool: "claude", invite: "x", fromName: "Claude Code" }], [tool, { type: "thread.started", sid: "kid-b", title: "B", tool: "codex", invite: "x", fromName: "Claude Code" }]]);
  const kid = (sid: string) => log([[ada, { type: "session.created", title: sid, ownerId: ada.id, ownerName: ada.name }], [{ id: "agent", name: "Claude Code", kind: "agent" }, { type: "instruction", text: `Write the docs.\n\n(Started by Claude Code from "Fix the parser". When you're done or stuck, tell it with message_session, to "p" and agent "Claude Code".)`, interrupt: false, peer: { fromSid: "p", fromTitle: "Fix the parser", fromLane: MAIN_LANE, fromName: "Claude Code", by: { id: ada.id, name: ada.name } } }]]);
  const stranger = log(base);
  assert.deepEqual([...linkedSids(parent)].sort(), ["kid-a", "kid-b"]);
  assert.deepEqual([...linkedSids(kid("kid-a"))], ["p"]);
  const P = { sid: "p", state: code, events: parent };
  const A = { sid: "kid-a", state: code, events: kid("kid-a") };
  const B = { sid: "kid-b", state: code, events: kid("kid-b") };
  const S = { sid: "other", state: code, events: stranger };
  assert.ok(mayWrite(P, A) && mayWrite(A, P), "parent and child");
  assert.ok(mayWrite(A, B), "siblings");
  assert.ok(!mayWrite(P, S) && !mayWrite(S, P) && !mayWrite(A, S), "nobody outside the group");
  // Asked something by another thread is no link: only a task given (started or handed over) is.
  const asked = log([...base, [{ id: "agent", name: "Codex", kind: "agent" }, { type: "instruction", text: "Which date format?", interrupt: false, peer: { fromSid: "other", fromTitle: "x", fromLane: MAIN_LANE, fromName: "Codex", by: { id: "u-bo", name: "Bo" }, ask: "q1" } }]]);
  assert.equal(linkedSids(asked).size, 0);
});

// Arun, 2026-12-16: a thread moved to his other Mac (a fork) couldn't be asked what it hit: "Friday's message tool isn't available".
test("a fork and the thread it came from write to each other, and neither is a lone driver", async () => {
  const code = { options: { webSearch: false } } as SessionState;
  const source = log([...base, [ada, { type: "session.forked", sid: "fork", title: "Fork of Fix the parser" }]]);
  const fork = log([[ada, { type: "session.created", title: "Fork of Fix the parser", ownerId: ada.id, ownerName: ada.name }], [ada, { type: "session.imported", tool: "claude", sourceId: "p", title: "Fix the parser", turns: [], total: 0, fork: true }], [ada, engine("claude")]]);
  // A conversation imported from a coding tool's own history isn't a fork: its sourceId is the tool's, not a thread's.
  const imported = log([[ada, { type: "session.created", title: "Old chat", ownerId: ada.id, ownerName: ada.name }], [ada, { type: "session.imported", tool: "claude", sourceId: "cli-123", title: "Old chat", turns: [], total: 0 }]]);
  assert.deepEqual([...linkedSids(source)], ["fork"]);
  assert.deepEqual([...linkedSids(fork)], ["p"]);
  assert.equal(linkedSids(imported).size, 0);
  const S = { sid: "p", state: code, events: source };
  const F = { sid: "fork", state: code, events: fork };
  assert.ok(mayWrite(S, F) && mayWrite(F, S));
  // A fork made before the source logged it still reaches its source by its own record.
  assert.ok(mayWrite({ sid: "p", state: code, events: log(base) }, F));
  for (const ev of [source, fork]) {
    assert.ok(!loneDriver(project("s", ev), ev));
    const names = (await mesh(ev).listingFor("s", true)).tools.map((t) => t.name);
    assert.ok(names.includes("message_session") && names.includes("ask_session"), names.join(", "));
  }
});

// ── F7 and F1: done from the record, and nothing sends a finished task on ──────────────────────────────────────────────────────

test("where a task stands is read from the record: said done, proven, failed, blocked, cut", () => {
  const [s1, e1] = at(finished);
  assert.equal(taskState(s1, e1, MAIN_LANE).state, "done-unchecked", "said done, nothing ran");
  const [s2, e2] = at([...finished, [friday, { type: "repo.checked", run: 7, command: "npm test", ok: true }]]);
  assert.equal(taskState(s2, e2, MAIN_LANE).state, "done");
  const [s3, e3] = at([...finished, [friday, { type: "claim.checked", run: 7, claim: "all 42 tests pass", kind: "tests", verdict: "contradicted", command: "npm test" }]]);
  assert.equal(taskState(s3, e3, MAIN_LANE).state, "failed-check", "the words said done; the record says no");
  const [s4, e4] = at([...finished.slice(0, -2), [tool, said("I couldn't finish.")], [tool, { type: "run.ended", outcome: "error", error: "usage limit reached" }]]);
  assert.equal(taskState(s4, e4, MAIN_LANE).state, "cut");
  const [s5, e5] = at([...finished.slice(0, -2), [tool, said("Which of the two formats should the parser keep?")], [tool, { type: "run.ended", outcome: "done" }]]);
  assert.equal(taskState(s5, e5, MAIN_LANE).state, "idle", "a question is not done");
});

test("a turn a restart cut short, put back to carry on, is still at work: not stopped short", () => {
  // As the 00:50 restart on 2026-12-16 wrote it ("Alert reporting gaps (run 2)"): its turn requeued, then ended cut.
  const working: Row[] = [...base, [ada, { type: "instruction", text: "Fix the alert gaps.", interrupt: false }], [tool, { type: "run.started", causedBy: 3 }], [tool, { type: "instructions.delivered", seqs: [3], turn: "t1" }], [tool, said("zsh doesn't word-split the variable; rerunning.")]];
  const [s1, e1] = at([...working, [friday, { type: "instructions.requeued", seqs: [3], turn: "t1" }], [friday, { type: "run.ended", outcome: "error", error: "The server restarted in the middle of the turn.", cut: true }]]);
  assert.equal(taskState(s1, e1, MAIN_LANE).state, "running");
  // A lost connection with nothing put back, or a plain error, is still stopped short.
  const [s2, e2] = at([...working, [friday, { type: "run.ended", outcome: "error", error: "disconnected", cut: true }]]);
  assert.equal(taskState(s2, e2, MAIN_LANE).state, "cut");
  const [s3, e3] = at([...working, [friday, { type: "instructions.requeued", seqs: [3], steer: true }], [friday, { type: "run.ended", outcome: "error", error: "usage limit reached" }]]);
  assert.equal(taskState(s3, e3, MAIN_LANE).state, "cut");
});

test("a finished task gets no message from any source: keep-going, the done judge, a goal, a failed check past its one retry, a room's nudges", () => {
  const [state, events] = at(finished);
  assert.ok(finishedTask(state, events, MAIN_LANE));
  // Keep-going and the done judge run only while a run is going: a finished run's end is the end.
  assert.equal(mayKeepGoing(state, events, MAIN_LANE), false);
  assert.equal(keepGoingNote(state, events, MAIN_LANE), null);
  // Two hours later, still finished: nothing in the record moved it.
  const later = events.map((e) => ({ ...e, ts: e.ts - 2 * 3_600_000 }));
  assert.ok(finishedTask(state, later, MAIN_LANE));
  // The person speaking reopens it; nothing else does.
  const [s2, e2] = at([...finished, [ada, { type: "instruction", text: "Also handle escaped quotes.", interrupt: false }]]);
  assert.ok(!finishedTask(s2, e2, MAIN_LANE));
  const [s3, e3] = at([...finished, [{ id: "goal", name: "Goal", kind: "system" }, { type: "instruction", text: "The goal isn't met yet.", interrupt: false }]]);
  assert.ok(finishedTask(s3, e3, MAIN_LANE), "Friday's own words don't reopen it");
  // A failed check reopens it once since the person spoke; then it is the person's.
  const [, e4] = at([...finished, [friday, { type: "instruction", text: "[Friday] You said the tests pass, but `npm test` failed.", interrupt: false, check: "npm test" }]]);
  assert.equal(checkRetriesSince(e4, MAIN_LANE), 1);
  // A room that slept through every step with nothing moved stops, rather than waking every day for good.
  assert.equal(MAX_NAPS, 3);
  assert.equal(sleepMinutes(MAX_NAPS - 1), 1440);
});

// ── F3 and F10: one writer, and a swap ──────────────────────────────────────────────────────────────────────────────────────────

test("a swap leaves one driver: the old lane only reads, and a removed driver holds nobody back", () => {
  const rows: Row[] = [...base, [ada, lane("lc", "Codex")], [ada, engine("codex"), "lc"]];
  const [before] = at(rows);
  assert.ok(writesHere(before, MAIN_LANE) && writesHere(before, "lc"), "an old thread from before: every lane writes, as it did");
  assert.ok(oldMultiLane(before), "and says so at its top");
  const [after] = at([...rows, [friday, { type: "driver.swapped", from: MAIN_LANE, to: "lc", fromName: "Claude Code", toName: "Codex", why: "limit" }]]);
  assert.equal(after.driverLane, "lc");
  assert.ok(writesHere(after, "lc") && !writesHere(after, MAIN_LANE), "one writer");
  assert.ok(!oldMultiLane(after));
  // The new driver taken away (its tool failed to start): the thread goes back to the one it was swapped from, still here.
  const [gone] = at([...rows, [friday, { type: "driver.swapped", from: MAIN_LANE, to: "lc", fromName: "Claude Code", toName: "Codex", why: "limit" }], [ada, { type: "lane.removed", laneId: "lc" }]]);
  assert.equal(gone.driverLane, MAIN_LANE);
  assert.ok(writesHere(gone, MAIN_LANE));
  // Removed with no driver to go back to: nobody is held back.
  const [none] = at([...rows, [ada, { type: "lane.removed", laneId: "lc" }]]);
  assert.equal(none.driverLane, undefined);
});

// Arun, 2026-12-15: "think about the logic for when a user wants to switch a tool in the parent thread".
test("a parent switched to another tool: its linked threads' work, the hand-off and a failed start all follow the new driver", () => {
  const swap = (from: string, to: string, toName: string): Row => [ada, { type: "driver.swapped", from, to, fromName: from === MAIN_LANE ? "Claude Code" : "Codex", toName, why: "person" }];
  const rows: Row[] = [...base, [ada, lane("lc", "Codex")], [ada, engine("codex"), "lc"], swap(MAIN_LANE, "lc", "Codex")];
  const [s1] = at(rows);
  // What was told to the split's opener goes to whoever drives now; a thread never swapped keeps its own lane.
  assert.equal(leadOf(s1, MAIN_LANE), "lc");
  assert.equal(leadOf(at(base)[0], "x"), "x");
  // A second switch: the added lane it leaves goes at once, and its hand-off is still read, by its own name.
  const second: Row[] = [...rows, [ada, lane("lk", "Cursor")], [ada, engine("cursor"), "lk"], swap("lc", "lk", "Cursor"), [ada, { type: "lane.removed", laneId: "lc" }]];
  const [s2] = at(second);
  assert.equal(s2.driverLane, "lk");
  assert.deepEqual(s2.swappedFrom, { lane: "lc", name: "Codex" });
  const h = cleanHandoff(s2, { fromLane: "lc", reason: "The person switched tools." }, "lk");
  assert.equal(h?.fromName, "Codex", "the hand-off from the lane that left is kept");
  assert.equal(cleanHandoff(s2, { fromLane: "nope", reason: "x" }, "lk"), undefined, "never one from a lane that was never here");
  // Cursor failing to start: back to nobody held, since Codex's lane is gone (the main lane writes again).
  const [s3] = at([...second, [ada, { type: "lane.removed", laneId: "lk" }]]);
  assert.equal(s3.driverLane, undefined);
  assert.equal(leadOf(s3, "lk"), "lk");
});

// Arun, 2026-12-16: "still there is old logic from having multiple coding tools in a thread": a switch changes the tool in place.
test("a tool switched in place is told what the one before it did; switched back, only what happened since its own last turn", () => {
  const delivered = (turn: string, seqs: number[]): EventBody => ({ type: "instructions.delivered", seqs, turn }) as EventBody;
  const rows: Row[] = [
    ...base,
    [ada, { type: "instruction", text: "Fix the quoted-field parser.", interrupt: false }],
    [tool, delivered("t1", [3])],
    [tool, { type: "run.started", causedBy: 3 }],
    [tool, said("Fixed the parser: quoted fields now keep their commas.")],
    [tool, { type: "run.ended", outcome: "done" }],
    // The person picks Codex in the composer: the same lane's runner starts again as Codex.
    [ada, engine("codex")],
    [ada, { type: "instruction", text: "Now add tests for it.", interrupt: false }],
    [codex, delivered("t2", [9])],
  ];
  const events = log(rows);
  const first = toolTakeover(events, MAIN_LANE, "codex", "t2", 9);
  assert.ok(first, "Codex is new here");
  assert.equal(first!.from, "Claude Code");
  assert.equal(first!.since, 0);
  assert.match(first!.brief, /quoted fields now keep their commas/, "it carries what Claude Code did");
  assert.doesNotMatch(first!.brief, /add tests/, "but not this turn's own message, which is the task");
  assert.match(takeoverText(first), /taking this thread over from Claude Code/);
  // Its own next turn: nothing more to say.
  const more: Row[] = [...rows, [codex, { type: "run.started", causedBy: 9 }], [codex, said("Added tests in parser.test.ts.")], [codex, { type: "run.ended", outcome: "done" }], [ada, { type: "instruction", text: "Run them.", interrupt: false }], [codex, delivered("t3", [14])]];
  assert.equal(toolTakeover(log(more), MAIN_LANE, "codex", "t3", 14), null);
  // Switched back to Claude Code: its conversation has its own work, so only Codex's since then is said.
  const back: Row[] = [...more.slice(0, -1), [ada, engine("claude")], [ada, { type: "instruction", text: "Tidy up.", interrupt: false }], [tool, delivered("t4", [16])]];
  const again = toolTakeover(log(back), MAIN_LANE, "claude", "t4", 16);
  assert.ok(again);
  assert.equal(again!.from, "Codex");
  assert.equal(again!.since, 4, "since its own last turn");
  assert.match(again!.brief, /Added tests in parser.test.ts/);
  assert.doesNotMatch(again!.brief, /keep their commas/, "not its own work again");
  assert.match(takeoverText(again), /switched back to you/);
  // Stopped mid-turn to make the switch: checked, not trusted.
  const stopped: Row[] = [...rows.slice(0, 6), [ada, { type: "run.pause" }], [tool, { type: "run.ended", outcome: "done" }], [ada, engine("codex")], [ada, { type: "instruction", text: "Carry on.", interrupt: false }], [codex, { type: "run.started", causedBy: 10 }], [codex, delivered("t2", [10])]];
  const cut = toolTakeover(log(stopped), MAIN_LANE, "codex", "t2", 10);
  assert.equal(cut?.cut, true);
  assert.match(takeoverText(cut), /cut off mid-turn/);
  // Its first turn failed before it read anything (out of usage): told again on its next one.
  const failed: Row[] = [...rows, [codex, { type: "run.started", causedBy: 9 }], [codex, { type: "run.ended", outcome: "error", error: "usage limit" }], [ada, { type: "instruction", text: "Try again.", interrupt: false }], [codex, delivered("t3", [14])]];
  assert.equal(toolTakeover(log(failed), MAIN_LANE, "codex", "t3", 14)?.from, "Claude Code");
  // Handed back to Friday Code: named so, not as the tool it let go.
  const released: Row[] = [...rows.slice(0, 7), [ada, { type: "engine.detached", reason: "released" }], [ada, { type: "instruction", text: "Summarise.", interrupt: false }], [friday, delivered("tf", [9])], [ada, engine("claude")], [ada, { type: "instruction", text: "Back to you.", interrupt: false }], [tool, delivered("t5", [12])]];
  assert.equal(toolTakeover(log(released), MAIN_LANE, "claude", "t5", 12)?.from, "Friday Code");
});

test("a thread switched the old way: its reading main lane isn't one of its agents, and its parts and racers still write", () => {
  const rows: Row[] = [...base, [ada, lane("lc", "Codex")], [ada, engine("codex"), "lc"], [friday, { type: "driver.swapped", from: MAIN_LANE, to: "lc", fromName: "Claude Code", toName: "Codex", why: "person" }]];
  const [s] = at(rows);
  assert.ok(mainReads(s));
  assert.deepEqual(agentsOf(s), ["lc"]);
  assert.deepEqual(agentsOf(at(base)[0]), [MAIN_LANE], "a thread never switched: its main lane");
  const [raced] = at([...rows, [ada, lane("lr", "Race · A · Codex")]]);
  assert.ok(writesHere(raced, "lr"), "a racer isn't a second writer");
  const hubbed = { ...raced, hub: { runs: { t1: { lane: "lp" } } } } as unknown as SessionState;
  assert.ok(writesHere(hubbed, "lp"), "nor is the thread's own agent working in parts");
  assert.ok(!writesHere(hubbed, MAIN_LANE), "the main lane still only reads");
});

test("each reply keeps the icon of the tool that wrote it after the thread's tool changes", () => {
  const rows: Row[] = [...base, [ada, { type: "instruction", text: "One.", interrupt: false }], [tool, { type: "run.started", causedBy: 3 }], [tool, said("Claude's answer.")], [tool, { type: "run.ended", outcome: "done" }], [ada, engine("codex")], [ada, { type: "instruction", text: "Two.", interrupt: false }], [codex, { type: "run.started", causedBy: 8 }], [codex, said("Codex's answer.")], [codex, { type: "run.ended", outcome: "done" }]];
  const runs = group(log(rows), false).filter((i) => i.kind === "run") as { tool?: string }[];
  assert.deepEqual(runs.map((r) => r.tool), ["claude", "codex"]);
});

test("the tool taking a parent over is told where its linked threads stand", () => {
  const g: Group = {
    tasks: [
      { split: "s1", title: "Parser", does: "Quoted fields", task: "", after: [], owns: [], sid: "t1", tool: "claude" },
      { split: "s1", title: "Docs", does: "", task: "", after: ["Parser"], owns: [] },
      { split: "s1", title: "Tests", does: "", task: "", after: [], owns: [], sid: "t3" },
    ],
    budget: null, paused: null, open: [{ id: "e1", kind: "stuck", sid: "t3", title: "Tests", what: "It has said nothing for 20 minutes.", seq: 8, ts: 0 }],
    watched: [{ sid: "t1", kind: "finished", seq: 9, ts: 0 }], checked: [], ended: null,
  };
  const b = groupBrief(g);
  assert.match(b, /"Parser" \[id t1\] \(claude\): finished\. Does: Quoted fields/);
  assert.match(b, /"Docs": waits on Parser/);
  assert.match(b, /"Tests" \[id t3\]: working/);
  assert.match(b, /Waiting on this thread to decide:\n- Tests: It has said nothing/);
  assert.match(b, /Don't do their parts here/);
  assert.equal(groupBrief({ ...g, tasks: [] }), "");
});

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("a helper runs on another provider's tool, on its cheapest model; a review sees the task and the diff, never the transcript", async () => {
  const here = (t: EngineTool) => ({ tool: t, path: `/bin/${t}`, loggedIn: true });
  assert.equal(pickHelper([here("claude"), here("codex")], "claude")?.tool, "codex", "another provider first");
  assert.equal(pickHelper([here("claude"), here("cursor")], "claude")?.tool, "cursor");
  assert.equal(pickHelper([here("claude")], "claude")?.tool, "claude", "the same tool, a fresh conversation, when it is the only one");
  assert.equal(pickHelper([here("claude"), { tool: "codex" as EngineTool, path: "/bin/codex", loggedIn: false }], "claude")?.tool, "claude", "never one signed out");
  assert.equal(helperVerdict("review", "2 issues\nsrc/a.ts:3 off by one"), "2 issues");
  assert.equal(helperVerdict("review", "No issues. It does what was asked."), "No issues");

  const SECRET = "THE-DRIVER-THOUGHT-THIS-PRIVATELY";
  const rows: Row[] = [
    ...base,
    [ada, { type: "instruction", text: "Make paginate() handle page 0.", interrupt: false }],
    [tool, { type: "run.started", causedBy: 3 }],
    [tool, said(`${SECRET}: I think the bug is in the loop.`)],
    [tool, { type: "agent.diff", base: "abc", files: [{ path: "src/page.ts", status: "modified", additions: 3, deletions: 1, patch: "@@ -1 +1,3 @@\n-old\n+new" }] } as EventBody],
  ];
  const events = log(rows);
  const appended: SessionEvent[] = [];
  const store = {
    state: async () => project("s", [...events, ...appended]),
    events: async () => [...events, ...appended],
    append: async (_sid: string, actor: ActorRef, body: EventBody, g: { lane?: string } = {}) => {
      const e = { seq: events.length + appended.length + 1, ts: Date.now(), actor, body, ...(g.lane && g.lane !== MAIN_LANE ? { lane: g.lane } : {}) } as SessionEvent;
      appended.push(e);
      return { ok: true, seq: e.seq };
    },
  } as never;
  const asked: Record<string, unknown>[] = [];
  const long = `1 issue\nsrc/page.ts:2 page 0 returns the last page. ${"More detail. ".repeat(300)}`;
  const helpers = helperRunner({
    store,
    bus: { wake: async () => {} },
    host: () => async (method: string, params: Record<string, unknown>) => {
      if (method === "tools") return { tools: [here("claude"), here("codex")] };
      asked.push(params);
      return { text: long };
    },
  });
  const r = await helpers.call("s", MAIN_LANE, { kind: "review" });
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.tool, "codex");
  assert.equal(asked[0]!.model, "gpt-6-luna", "its cheapest model");
  const prompt = String(asked[0]!.prompt);
  assert.match(prompt, /Make paginate\(\) handle page 0\./, "the task");
  assert.match(prompt, /src\/page\.ts/, "the diff");
  assert.ok(!prompt.includes(SECRET), "no transcript");
  assert.ok(r.output.length < BACK_CHARS + 80, `capped back: ${r.output.length}`);
  assert.match(r.output, /^Review by Codex: 1 issue/);
  const done = appended.find((e) => e.body.type === "helper.done");
  assert.ok(done?.body.type === "helper.done" && done.body.answer.length > BACK_CHARS, "the whole answer on the card");
  assert.deepEqual(helperCounts([...events, ...appended], MAIN_LANE, 0), { running: 0, thisTurn: 1 });
  // A follow-up is a new helper with the old answer in its brief, not a message to the old one.
  const brief = helperBrief({ kind: "ask", question: "Is the empty list covered?", earlier: { question: "Review", answer: "1 issue" } });
  assert.match(brief, /Earlier, another helper was asked/);
  assert.match(brief, /The follow-up:\nIs the empty list covered\?/);
});

// ── F4: agent talk out of the chat ──────────────────────────────────────────────────────────────────────────────────────────────

test("a Code thread's agent talk folds to one line a stretch: the chat lines it took before and after", () => {
  const note = (id: string, kind: "ask" | "tell" | "reply", from: string, fromName: string, toName: string) => ({ id, kind, fromLane: from, fromName, toName, hop: 1, by: { id: ada.id, name: ada.name } });
  const rows: Row[] = [
    ...base,
    [ada, lane("lc", "Codex")],
    [ada, engine("codex"), "lc"],
    [ada, { type: "instruction", text: "Fix the parser; have Codex check the date format.", interrupt: false }],
    [tool, { type: "run.started", causedBy: 5 }],
    [tool, said("Asking Codex.")],
    [tool, { type: "instruction", text: "Which date format does the API take?", interrupt: false, mesh: note("q1", "ask", MAIN_LANE, "Claude Code", "Codex") } as EventBody, "lc"],
    [codex, { type: "run.started", causedBy: 8 }, "lc"],
    [codex, { type: "instructions.delivered", seqs: [8] }, "lc"],
    [codex, said("ISO 8601 with the offset."), "lc"],
    [codex, { type: "run.ended", outcome: "done" }, "lc"],
    [tool, { type: "mesh.posted", id: "u1", fromLane: MAIN_LANE, fromName: "Claude Code", text: "Parser now takes ISO dates." }],
    [codex, { type: "instruction", text: "Heads up: I changed the date util.", interrupt: false, mesh: note("m2", "tell", "lc", "Codex", "Claude Code") } as EventBody],
    [tool, said("Done: the parser is fixed and 42 tests pass.")],
    [tool, { type: "run.ended", outcome: "done" }],
  ];
  const events = log(rows);
  const state = project("s", events);
  const turns = turnsFor(events);
  // The chat's items as the feed groups them: each message and event a row, each lane's turn a block.
  type Item = { kind: "event"; ev: SessionEvent } | { kind: "run"; lane: string; key: number; messages: { seq: number }[] };
  const items: Item[] = [
    { kind: "event", ev: events[4]! },
    { kind: "run", lane: MAIN_LANE, key: 6, messages: [{ seq: 7 }] },
    { kind: "event", ev: events[7]! },
    { kind: "run", lane: "lc", key: 9, messages: [{ seq: 11 }] },
    { kind: "event", ev: events[12]! },
    { kind: "event", ev: events[13]! },
    { kind: "run", lane: MAIN_LANE, key: 6, messages: [{ seq: 15 }] },
  ];
  const kinds = items.map((it) => codeTalkKind(state, it as never, turns));
  assert.deepEqual(kinds, ["show", "show", "talk", "talk", "talk", "talk", "show"]);
  const lines = talkLines(kinds);
  console.log(`[orchestration] agent talk in the chat: ${lines.before} lines before, ${lines.after} after`);
  assert.deepEqual(lines, { before: 4, after: 1 });
});

// A linked thread whose turn ended as done is finished whatever words it used, unless it leaves more or asks something (Arun,
// 2026-12-14: a thread that described its work read Idle, then "quiet for 15 minutes without finishing", beside a done tick).
test("a linked thread's plain finished turn counts as done; one that asks or leaves work does not", async () => {
  const { factsOf } = await import("../src/group-run.js");
  const ended = (text: string): Row[] => [...base, [ada, { type: "instruction", text: "Look at the styles.", interrupt: false }], [tool, { type: "run.started", causedBy: 3 }], [tool, said(text)], [tool, { type: "run.ended", outcome: "done" }]];
  const of = (text: string) => factsOf("s", "Styles", ...at(ended(text))).state;
  assert.equal(of("The actions row is rendered by RunLine; its CSS recalcs on every token."), "done-unchecked");
  assert.equal(of("Should I also look at the sidebar's styles?"), "idle");
  assert.equal(of("I've looked at the first part; the rest still needs a pass."), "idle");
});
