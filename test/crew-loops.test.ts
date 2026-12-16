// Crew mates keep working instead of looping into the same wall (crew log audit, 2026-12-16): a routine blocked on a missing
// connection waits for it, a retry is told why the last try failed, an expired login is handed on, a waiting turn isn't nudged, a
// goal remembers what it tried, a room with a dated goal sleeps on, and a mate wakes when its pull request's checks finish.
import assert from "node:assert/strict";
import test from "node:test";
import { goalCall } from "../src/goal-tool.js";
import { keepGoingNote, mayKeepGoing } from "../src/keep-going.js";
import { signedOut } from "../src/limit-reset.js";
import { checksStand, lookOnce, type LookDeps, type PrCheck, type WakeSeen } from "../src/mate-wakes.js";
import { retryAfterError } from "../src/recovery.js";
import { project, type SessionState } from "../src/session/projection.js";
import { keepsSleeping } from "../src/team-selfrun.js";
import { blockerOf, cleanWake, describeWake, MAX_RETRIES, retryDepth, retryDue, retryText, routineBlocked, runVerdict, type CheckIn, type RoutineRun, type WakeOn } from "../src/teammate-checkins.js";
import { cleanGoal, goalCheckText, goalsWorkedOn, noteTried, type Goal } from "../src/teammate-goals.js";
import { MAIN_LANE, type ActorRef, type EventBody, type SessionEvent } from "../src/types.js";

// ── 1. A routine blocked on a missing connection ─────────────────────────────────────────────────────────────

test("what a run was blocked on is read from its words: an app or extension that isn't connected", () => {
  assert.equal(blockerOf("I couldn't check your inbox: the Gmail connector isn't connected."), "Gmail");
  assert.equal(blockerOf("Chrome isn't connected, so I couldn't open the dashboard."), "Chrome");
  assert.equal(blockerOf("Notion is not connected yet"), "Notion");
  assert.equal(blockerOf("There's no Slack connection here."), "Slack");
  assert.equal(blockerOf("Connect Linear first, then I can file it."), "Linear");
  // What comes back by itself, or a pronoun, is no blocker.
  assert.equal(blockerOf("The computer isn't connected right now."), null);
  assert.equal(blockerOf("It isn't connected."), null);
  assert.equal(blockerOf("Posted the summary to the channel."), null);
  assert.equal(blockerOf(undefined), null);
});

test("a run that stopped on a missing connection fails with that sentence, and the clock doesn't retry it", () => {
  const v = runVerdict({ outcome: "done", said: "Checked the queue. The Gmail connector isn't connected, so I couldn't read new mail." });
  assert.deepEqual(v, { state: "failed", reason: "The Gmail connector isn't connected, so I couldn't read new mail.", noRetry: true });
  assert.equal(runVerdict({ outcome: "done", said: "NO_UPDATE" }).state, "succeeded");
  assert.equal(runVerdict({ outcome: "error", error: "Chrome isn't connected.", said: "" }).noRetry, true);
});

test("two runs in a row on the same blocker make the routine wait; one, or two different ones, don't", () => {
  const r = (id: string, reason: string, over: Partial<RoutineRun> = {}): RoutineRun => ({ id, start: 1, end: 2, state: "failed", reason, ...over });
  assert.equal(routineBlocked({ runs: [r("a", "Gmail connector isn't connected."), r("b", "The Gmail connector isn't connected.")] }), "Gmail");
  assert.equal(routineBlocked({ runs: [r("a", "Gmail connector isn't connected.")] }), null, "once is not yet a pattern");
  assert.equal(routineBlocked({ runs: [r("a", "Gmail isn't connected."), r("b", "Chrome isn't connected.")] }), null);
  assert.equal(routineBlocked({ runs: [r("a", "Gmail isn't connected."), r("b", "Nothing new", { state: "succeeded" })] }), null, "a run that worked lifts it");
  assert.equal(routineBlocked({ runs: [r("a", "Gmail isn't connected."), r("b", "Gmail isn't connected."), r("c", "", { state: "running", end: undefined })] }), "Gmail", "a run under way isn't counted");
});

// ── 2. A retry is told why the last one failed, and a second is allowed ───────────────────────────────────────

const routine: CheckIn = { id: "r1abc", name: "Digest", text: "Send the digest", every: "daily", at: "08:00", days: [], tz: "UTC" };
const failed = (id: string, end: number, over: Partial<RoutineRun> = {}): RoutineRun => ({ id, start: end - 1000, end, state: "failed", reason: "The model's server had an error (500).", ...over });

test("a failed routine run is tried twice, each retry down the chain, then the mate asks", () => {
  const t0 = 1_000_000;
  const later = t0 + 20 * 60_000;
  assert.equal(MAX_RETRIES, 2);
  assert.equal(retryDue({ ...routine, runs: [failed("a", t0)] }, later)?.id, "a", "the first run is retried");
  assert.equal(retryDue({ ...routine, runs: [failed("a", t0, { retried: true }), failed("b", t0, { retryOf: "a" })] }, later)?.id, "b", "and its retry once more");
  const spent = [failed("a", t0, { retried: true }), failed("b", t0, { retryOf: "a", retried: true }), failed("c", t0, { retryOf: "b" })];
  assert.equal(retryDepth(spent, spent[2]!), 2);
  assert.equal(retryDue({ ...routine, runs: spent }, later), null, "a third retry isn't made");
});

test("a retry is asked with the reason the last try failed, and to take another way", () => {
  const ask = retryText("[Check-in] Send the digest", { reason: "The Gmail API answered 403." });
  assert.ok(ask.startsWith("[Check-in] Send the digest"), "its run is still matched by its ask's start");
  assert.match(ask, /The last try failed: The Gmail API answered 403\. Take a different approach this time/);
});

// ── 3. An expired login is a sign-in, not an error to retry ──────────────────────────────────────────────────

test("Claude Code's expired-login words read as signed out, and Friday doesn't retry the turn", () => {
  const expired = 'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired. Please obtain a new token or refresh your existing token."}}';
  assert.equal(signedOut(expired), true);
  assert.equal(signedOut("Invalid API key · Please run /login"), true);
  assert.equal(signedOut("API Error: 500 Internal server error"), false);
  const actor: ActorRef = { id: "engine", name: "Claude Code", kind: "agent" };
  const events = [
    { seq: 1, ts: 1, actor: { id: "u", name: "Ada", kind: "human" }, body: { type: "instruction", text: "Do the thing", interrupt: false } },
    { seq: 2, ts: 2, actor, body: { type: "run.ended", outcome: "error", error: expired } },
  ] as SessionEvent[];
  assert.deepEqual(retryAfterError(events, MAIN_LANE, events[1]!, { by: "friday" }), { retry: false, why: "signed-out" });
});

// ── 4. No keep-going nudge on a turn that waits ──────────────────────────────────────────────────────────────

const human: ActorRef = { id: "u-ada", name: "Ada", kind: "human" };
const tool: ActorRef = { id: "engine", name: "Claude Code", kind: "agent" };
const friday: ActorRef = { id: "friday", name: "Friday", kind: "system" };
const log = (rows: [ActorRef, EventBody][]): SessionEvent[] => rows.map(([actor, body], i) => ({ seq: i + 1, ts: Date.now(), actor, body }) as SessionEvent);
const said = (text: string): EventBody => ({ type: "agent.message", text, toolCalls: [] });
const begun: [ActorRef, EventBody][] = [
  [human, { type: "session.created", title: "t", ownerId: human.id, ownerName: human.name }],
  [human, { type: "instruction", text: "Ship the release notes.", interrupt: false }],
  [tool, { type: "run.started", causedBy: 2 }],
  [tool, { type: "instructions.delivered", seqs: [2] }],
];
const at = (...more: [ActorRef, EventBody][]): [SessionState, SessionEvent[]] => {
  const events = log([...begun, ...more]);
  return [project("s", events), events];
};

test("saying what it will do next isn't nudged when that waits on someone", () => {
  const [s, e] = at([tool, said("Drafted them. Next I'll post them once you give the go-ahead.")]);
  assert.equal(keepGoingNote(s, e, MAIN_LANE), null);
  const [s2, e2] = at([tool, said("Drafted them. Next I'll post them to the changelog.")]);
  assert.match(keepGoingNote(s2, e2, MAIN_LANE) ?? "", /you said what you would do next/, "with nothing it waits on, it still is");
});

test("a pause another mate passed on holds it, as the person's own does", () => {
  const relay: EventBody = { type: "instruction", text: "Pause for now.", interrupt: false, mesh: { id: "m1", kind: "tell", fromLane: "nova", fromName: "Nova", toName: "Claude Code", hop: 1, by: "u-ada" } } as unknown as EventBody;
  const [s, e] = at([friday, relay], [tool, said("Next I'll post them to the changelog.")]);
  assert.equal(mayKeepGoing(s, e, MAIN_LANE), false);
  const [s2, e2] = at([tool, said("Paused, as Nova said; I'll carry on when Ada says so.")]);
  assert.equal(mayKeepGoing(s2, e2, MAIN_LANE), false, "its own words that it holds as told");
});

test("one nudge per turn end: one waiting on its answer isn't followed by another", () => {
  const nudge: EventBody = { type: "instruction", text: "Keep going: you said what you would do next.", interrupt: false, keepGoing: true };
  const [s, e] = at([tool, said("Next I'll post them to the changelog.")], [friday, nudge]);
  assert.equal(mayKeepGoing(s, e, MAIN_LANE), false);
  const [s2, e2] = at([tool, said("Next I'll post them to the changelog.")], [friday, nudge], [tool, { type: "agent.message", text: "", toolCalls: [{ id: "c", name: "bash", arguments: "{}" }] }], [tool, said("Next I'll tag the release.")]);
  assert.equal(mayKeepGoing(s2, e2, MAIN_LANE), true, "once it answered and moved, the next turn end may be nudged");
});

// ── 5. Goals remember what was tried; a room with a dated goal sleeps on ────────────────────────────────────

const goal = (over: Record<string, unknown> = {}): Goal => cleanGoal({ id: "g1abc", title: "Reach 500 stars", target: 500, metric: "GitHub stars of example/repo", every: "daily", at: "09:00", tz: "UTC", ...over }, "g1abc", 1)!;

test("what a goal tried is kept once, the newest few, and its check says not to repeat it", () => {
  let g = noteTried(goal(), "Posted on the forum (no replies)", 10);
  g = noteTried(g, "Posted on the forum (no replies)", 20);
  assert.equal(g.tried!.length, 1, "the same thing again is kept once");
  for (let i = 0; i < 12; i++) g = noteTried(g, `try ${i}`, 30 + i);
  assert.equal(g.tried!.length, 8);
  assert.equal(cleanGoal(g, "x")!.tried!.length, 8, "kept through a save");
  assert.match(goalCheckText(noteTried(goal(), "Posted on the forum", 1), 2), /Tried already, and it didn't work: Posted on the forum\. Don't repeat these/);
  assert.doesNotMatch(goalCheckText(goal(), 2), /Tried already/);
});

test("the goal a looping turn was on: the one whose check started it, else the one with a step under way", () => {
  const a = goal();
  const b = cleanGoal({ id: "g2abc", title: "Ship the docs", every: "daily", at: "09:00", tz: "UTC", steps: [{ id: "s1", text: "Write the intro", state: "doing" }] }, "g2abc", 1)!;
  assert.deepEqual(goalsWorkedOn([a, b], goalCheckText(a, 2)), ["g1abc"]);
  assert.deepEqual(goalsWorkedOn([a, b], "Something else"), ["g2abc"]);
  assert.deepEqual(goalsWorkedOn([{ ...b, done: 5 }], ""), [], "a done goal isn't written to");
});

test("a step that failed leaves the open steps, is kept as tried, and isn't suggested again", () => {
  const g = cleanGoal({ ...goal(), steps: [{ id: "s1", text: "Post on the forum", state: "doing" }] }, "g1abc", 1)!;
  const c = { name: "Ivy", own: true, now: 50, tz: "UTC", newId: (p: string) => `${p}new` };
  const r = goalCall([g], { action: "step", goal: "g1abc", step: "s1", state: "failed", note: "no replies in a week" }, c);
  const next = r.next![0]!;
  assert.equal(next.steps.length, 0);
  assert.deepEqual(next.tried, [{ at: 50, what: "Post on the forum (no replies in a week)" }]);
  const again = goalCall([next], { action: "steps", goal: "g1abc", steps: [{ text: "Post on the forum" }] }, c);
  assert.equal(again.isError, true);
  assert.match(again.output, /tried already/);
});

test("a room that slept through every step sleeps on while a dated goal or a wake on something besides the clock is open", () => {
  const now = Date.parse("2026-12-16T12:00:00Z");
  assert.equal(keepsSleeping({ goals: [{ due: "2026-12-23" }], lanes: ["a"] }, now), true);
  assert.equal(keepsSleeping({ goals: [{ due: "2026-12-01" }], lanes: ["a"] }, now), false, "a goal past its day doesn't");
  assert.equal(keepsSleeping({ goals: [{ due: "2026-12-23", done: 1 }], lanes: ["a"] }, now), false);
  assert.equal(keepsSleeping({ goals: [{}], lanes: ["a"] }, now), false, "nor one with no date");
  assert.equal(keepsSleeping({ goals: [], wakes: { w: { id: "w", lane: "a", on: { task: "t1" }, then: "" } }, lanes: ["a"] }, now), true);
  assert.equal(keepsSleeping({ goals: [], wakes: { w: { id: "w", lane: "a", on: { person: true }, then: "" } }, lanes: ["a"] }, now), true, "waiting on the person's answer");
  assert.equal(keepsSleeping({ goals: [], wakes: { w: { id: "w", lane: "a", on: { at: now + 1 }, then: "" } }, lanes: ["a"] }, now), false, "a clock wake is the sleep itself");
  assert.equal(keepsSleeping({ goals: [], lanes: ["a"], watching: true }, now), true, "a mate's routine woken by GitHub, a page or an app");
});

// ── 6. A mate wakes when its pull request's checks finish ────────────────────────────────────────────────────

test("a checks wake names its pull request, and says what it watches", () => {
  const on = cleanWake({ kind: "github", repo: "example/repo", event: "checks", pr: "#42" });
  assert.deepEqual(on, { kind: "github", repo: "example/repo", event: "checks", pr: 42 });
  assert.equal(cleanWake({ kind: "github", repo: "example/repo", event: "checks" }), null, "without a pull request it isn't one");
  assert.equal(describeWake(on!), "Checks finish on PR #42");
  assert.equal(checksStand([]), "pending", "no checks yet is still waiting");
  assert.equal(checksStand([{ name: "test", bucket: "pass" }, { name: "lint", bucket: "pending" }]), "pending");
  assert.equal(checksStand([{ name: "test", bucket: "pass" }, { name: "lint", bucket: "fail" }]), "done:lint=fail|test=pass");
});

test("the mate is woken when its pull request's checks finish, passed or failed, once each time they run", async () => {
  const on = cleanWake({ kind: "github", repo: "example/repo", event: "checks", pr: 42 }) as WakeOn;
  let rows: PrCheck[] = [{ name: "test", bucket: "pending" }];
  let now = 1_000;
  const d: LookDeps = { gh: async () => ({}) as never, tools: async () => [], call: async () => ({ text: "", isError: false }), prChecks: async () => rows, now: () => now };
  let seen: WakeSeen | null = null;
  const look = async () => {
    now += 60_000;
    const got = await lookOnce(on, "Ivy", seen, d);
    seen = got.seen;
    return got.news;
  };
  assert.equal(await look(), null, "the first look only notes where they are");
  assert.equal(await look(), null, "still running");
  rows = [{ name: "test", bucket: "fail" }, { name: "lint", bucket: "pass" }];
  const red = await look();
  assert.equal(red?.reason, "1 check failed on PR #42");
  assert.match(red!.what, /test: fail/);
  assert.equal(await look(), null, "said once");
  rows = [{ name: "test", bucket: "pending" }, { name: "lint", bucket: "pass" }];
  assert.equal(await look(), null);
  rows = [{ name: "test", bucket: "pass" }, { name: "lint", bucket: "pass" }];
  assert.equal((await look())?.reason, "checks passed on PR #42", "a rerun that went green wakes it again");
  await assert.rejects(lookOnce(on, "Ivy", null, { ...d, prChecks: undefined }), /can't read a pull request's checks/);
});
