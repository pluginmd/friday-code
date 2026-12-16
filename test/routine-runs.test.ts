// A routine's history (spec 28, behaviour 6): each run's state and reason, the last 20 kept, the 5-minute gap, the wake cap of 8 a
// day, and a failed run tried once more after a wait.
import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanCheckIn, cleanRuns, endRun, keepRunState, MAX_CHECKINS, MAX_RUNS, MAX_WAKES_PER_DAY, MIN_GAP_MS, RETRY_WAIT_MS, retryDue, runsToday, runVerdict, startRun, tooSoon, wakeCapped,
  type CheckIn, type RoutineRun,
} from "../src/teammate-checkins.js";

const run = (id: string, start: number, over: Partial<RoutineRun> = {}): RoutineRun => ({ id, start, state: "running", ...over });
const base: CheckIn = { id: "r1abc", name: "Check CI", text: "Check CI", every: "daily", at: "08:00", days: [], tz: "UTC" };

test("a run begins as Running, ends Succeeded or Failed with its reason, and only the last 20 are kept", () => {
  let runs: RoutineRun[] | undefined;
  for (let i = 0; i < 25; i++) runs = startRun(runs, run(`x${i}`, i * 1000));
  assert.equal(runs!.length, MAX_RUNS);
  assert.equal(runs![0]!.id, "x5", "the oldest went");
  const ended = endRun(runs, "x24", { state: "failed", reason: "GitHub sign-in expired", at: 99_000 });
  assert.deepEqual(ended.at(-1), { id: "x24", start: 24_000, state: "failed", end: 99_000, reason: "GitHub sign-in expired" });
  assert.equal(ended[0]!.state, "running", "another run is untouched");
  const proved = endRun(ended, "x23", { state: "succeeded", proof: { sid: "s1", seq: 42 }, at: 1 });
  assert.deepEqual(proved.at(-2)!.proof, { sid: "s1", seq: 42 });
});

test("how a run ended in plain words", () => {
  assert.deepEqual(runVerdict({ outcome: "done", said: "Posted 38 Zendesk tickets to Slack. Then I stopped." }), { state: "succeeded", reason: "Posted 38 Zendesk tickets to Slack." });
  assert.deepEqual(runVerdict({ outcome: "done", said: "NO_UPDATE" }), { state: "succeeded", reason: "Nothing new" });
  assert.deepEqual(runVerdict({ outcome: "done", said: "" }), { state: "succeeded" });
  assert.deepEqual(runVerdict({ outcome: "error", error: "Claude Code isn't signed in. Run claude login.", said: "" }), { state: "failed", reason: "Its tool is signed out: sign in again to continue." });
  assert.deepEqual(runVerdict({ outcome: "done", said: "Done.", handOver: "github.com needs you" }), { state: "failed", reason: "github.com needs you", noRetry: true });
  assert.equal(runVerdict({ outcome: "error", error: 'API Error: 500 {"type":"error","error":{"type":"api_error"}}', said: "" }).reason, "The model's server had an error (500).");
  assert.equal(runVerdict({ outcome: "error", error: "Claude Code is not signed in. Run claude login.", said: "" }).reason, "Its tool is signed out: sign in again to continue.");
  assert.equal(runVerdict({ outcome: "error", error: "You've hit your usage limit.", said: "" }).reason, "Its tool hit a usage limit.");
  assert.equal(runVerdict({ outcome: "error", error: 'Could not read the file {"path": "x"}', said: "" }).reason, "Could not read the file");
  assert.equal(runVerdict({ outcome: "waiting", said: "?" }).state, "failed");
  assert.equal(runVerdict({ outcome: "stopped", said: "" }).reason, "Stopped before it finished.");
  assert.ok(runVerdict({ outcome: "error", error: "x".repeat(400), said: "" }).reason!.length <= 140);
});

test("limits: 5 minutes between scheduled runs, 8 wakes a day, 50 routines", () => {
  const t0 = 1_000_000_000;
  const c = { ...base, runs: [run("a", t0, { state: "succeeded", end: t0 + 5000 })] };
  assert.equal(tooSoon(c, t0 + MIN_GAP_MS - 1), true);
  assert.equal(tooSoon(c, t0 + MIN_GAP_MS), false);
  assert.equal(tooSoon({ runs: [run("t", t0, { test: true })] }, t0 + 1000), false, "a test run is the person's, not the clock's");
  const wake: CheckIn = { ...base, on: { kind: "folder" } };
  const runs = Array.from({ length: MAX_WAKES_PER_DAY }, (_, i) => run(`w${i}`, t0 + i * 60_000, { state: "succeeded", end: t0 + i * 60_000 + 1000 }));
  assert.equal(wakeCapped({ ...wake, runs }, t0 + 10 * 60_000), true, "eight in a day is the cap");
  assert.equal(wakeCapped({ ...wake, runs: runs.slice(1) }, t0 + 10 * 60_000), false, "seven is under the cap");
  assert.equal(wakeCapped({ ...wake, runs }, t0 + 25 * 3_600_000), false, "a day later they are not counted");
  assert.equal(runsToday({ runs }, t0 + 10 * 60_000), 8);
  assert.equal(wakeCapped({ ...base, runs }, t0 + 10 * 60_000), false, "a schedule has no wake cap");
  assert.equal(MAX_CHECKINS, 50);
});

test("a failed run is tried once more after a wait, then not again", () => {
  const t0 = 1_000_000_000;
  const failed = run("a", t0, { state: "failed", end: t0 + 1000, reason: "GitHub sign-in expired" });
  const c: CheckIn = { ...base, runs: [failed] };
  assert.equal(retryDue(c, t0 + 1000 + RETRY_WAIT_MS - 1), null, "not before the wait");
  assert.equal(retryDue(c, t0 + 1000 + RETRY_WAIT_MS)?.id, "a");
  assert.equal(retryDue(c, t0 + 4 * 3_600_000), null, "not hours later");
  assert.equal(retryDue({ ...c, runs: [{ ...failed, retried: true }] }, t0 + 20 * 60_000), null, "already tried again");
  assert.equal(retryDue({ ...c, runs: [{ ...failed, retryOf: "z" }] }, t0 + 20 * 60_000)?.id, "a", "a first retry that failed is tried once more");
  assert.equal(retryDue({ ...c, runs: [{ id: "y", start: t0, state: "failed", retried: true }, { id: "z", start: t0, state: "failed", retryOf: "y", retried: true }, { ...failed, retryOf: "z" }] }, t0 + 20 * 60_000), null, "a second retry that failed asks, it isn't tried a third time");
  assert.equal(retryDue({ ...c, runs: [{ ...failed, test: true }] }, t0 + 20 * 60_000), null, "a test run is not retried");
  assert.equal(retryDue({ ...c, on: { kind: "folder" } }, t0 + 20 * 60_000), null, "a wake isn't retried");
  assert.equal(retryDue({ ...c, off: true }, t0 + 20 * 60_000), null);
  assert.equal(retryDue({ ...c, runs: [run("b", t0)] }, t0 + 20 * 60_000), null, "a run still going is left alone");
});

test("runs survive the page saving a routine, and a wild one is cleaned", () => {
  const had: CheckIn = { ...base, runs: [run("a", 5, { state: "succeeded", end: 9 })], last: "2026-12-11" };
  const fromPage = cleanCheckIn({ ...base, runs: [run("fake", 1, { state: "failed", end: 2 })], text: "Check CI now" }, "r9abc")!;
  assert.equal(keepRunState(fromPage, had).runs?.[0]?.id, "a", "the server's record stands, not what the page sent");
  assert.equal(keepRunState({ ...fromPage }, undefined).runs, undefined);
  assert.deepEqual(cleanRuns([{ id: "a", start: 1, state: "bogus" }, { id: 5 }, null, { id: "b", start: 2, state: "failed", reason: "x".repeat(300) }]).map((r) => [r.id, r.reason?.length]), [["b", 200]]);
  const kept = cleanCheckIn({ ...base, runs: Array.from({ length: 30 }, (_, i) => run(`q${i}`, i)) }, "r8abc")!;
  assert.equal(kept.runs?.length, MAX_RUNS);
});
