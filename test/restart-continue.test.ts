// A turn cut short by Friday or its runner restarting (restart-continue.ts): resumed with one line where its conversation holds
// it, at most three times in five minutes on a lane.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTINUE_RESTART, cutShortTurn, jobsCutByRestart, jobsCutWords, JOBS_CUT_PREFIX, RESTART_LIMIT, restartsLately } from "../src/restart-continue.js";
import { machineKey, sameMachine } from "../src/machine-name.js";
import { lanesToReattach } from "../src/reattach.js";
import { MAIN_LANE, type ActorRef, type EventBody, type SessionEvent } from "../src/types.js";

const ada: ActorRef = { id: "u-ada", name: "Ada", kind: "human" };
const tool: ActorRef = { id: "engine", name: "Claude Code", kind: "agent" };
const NOW = Date.UTC(2026, 11, 7, 12);

function log(rows: [ActorRef, EventBody, number?][]): SessionEvent[] {
  return rows.map(([actor, body, ts], i) => ({ seq: i + 1, ts: ts ?? NOW - 60_000, actor, body }) as SessionEvent);
}
const asked: EventBody = { type: "instruction", text: "Fix the cart total.", interrupt: false };

test("a turn the tool had got going on is resumed with a line; one cut before it did anything is sent again whole", () => {
  assert.match(CONTINUE_RESTART, /^Continue where you left off\. Your last turn was cut short when Friday restarted\. Before you redo a step that changes something .*, check whether it already ran\.$/);
  const worked = log([
    [ada, asked],
    [tool, { type: "run.started", causedBy: 1 }],
    [tool, { type: "instructions.delivered", seqs: [1], turn: "t1" }],
    [tool, { type: "agent.message", text: "Looking at the cart.", toolCalls: [] }],
    [tool, { type: "instructions.requeued", seqs: [1], turn: "t1" }],
  ]);
  assert.equal(cutShortTurn(worked, MAIN_LANE, [1]), true);
  const nothingYet = log([
    [ada, asked],
    [tool, { type: "run.started", causedBy: 1 }],
    [tool, { type: "instructions.delivered", seqs: [1], turn: "t1" }],
    [tool, { type: "instructions.requeued", seqs: [1], turn: "t1" }],
  ]);
  assert.equal(cutShortTurn(nothingYet, MAIN_LANE, [1]), false);
  // A message a running turn couldn't take (a steer put back) is no cut turn.
  const steer = log([
    [ada, asked],
    [tool, { type: "instructions.delivered", seqs: [1], turn: "t1" }],
    [tool, { type: "agent.message", text: "On it.", toolCalls: [] }],
    [tool, { type: "instructions.requeued", seqs: [1], steer: true }],
  ]);
  assert.equal(cutShortTurn(steer, MAIN_LANE, [1]), false);
  // Something else queued with it since: a new turn, sent whole.
  assert.equal(cutShortTurn(worked, MAIN_LANE, [1, 9]), false);
});

test("restarts are counted per lane over the last five minutes", () => {
  const cut = (ts: number, lane?: string) => ({ seq: 1, ts, actor: tool, body: { type: "instructions.requeued", seqs: [1], turn: "t" }, ...(lane ? { lane } : {}) }) as SessionEvent;
  const events = [cut(NOW - 60_000), cut(NOW - 120_000), cut(NOW - 180_000), cut(NOW - 240_000), cut(NOW - 10 * 60_000), cut(NOW - 1000, "lx")];
  assert.equal(restartsLately(events, MAIN_LANE, NOW), 4);
  assert.ok(restartsLately(events, MAIN_LANE, NOW) > RESTART_LIMIT, "a fourth in five minutes isn't carried on by itself");
  assert.equal(restartsLately(events, "lx", NOW), 1);
});

test("a thread waiting on its own background jobs is told they stopped with the restart, once, and only when it was waiting", () => {
  const waiting = log([
    [ada, asked],
    [tool, { type: "run.started", causedBy: 1 }],
    [tool, { type: "agent.task", id: "b1", status: "running", description: "Run the project test suite", agentType: "command", background: true }],
    [tool, { type: "agent.message", text: "Waiting on the suite; I'll be woken when it finishes.", toolCalls: [] }],
    [tool, { type: "run.ended", outcome: "done" }],
  ]);
  assert.deepEqual(jobsCutByRestart(waiting, MAIN_LANE, NOW), ["Run the project test suite"]);
  assert.match(jobsCutWords(["Run the project test suite"]), /^\[Friday\] Friday restarted, and the background jobs you were waiting on stopped with it \(“Run the project test suite”\)\. Check how far they got/);
  // Told already: not again at the next restart.
  const told = [...waiting, { seq: 6, ts: NOW, actor: tool, body: { type: "instruction", text: jobsCutWords(["x"]), interrupt: false } } as SessionEvent];
  assert.ok(jobsCutWords([]).startsWith(JOBS_CUT_PREFIX));
  assert.deepEqual(jobsCutByRestart(told, MAIN_LANE, NOW), []);
  // The job ended: nothing to say.
  const ended = [...waiting, { seq: 6, ts: NOW, actor: tool, body: { type: "agent.task", id: "b1", status: "done", summary: "passed" } } as SessionEvent];
  assert.deepEqual(jobsCutByRestart(ended, MAIN_LANE, NOW), []);
  // At work again, or a day-old job: nothing either.
  const again = [...waiting, { seq: 6, ts: NOW, actor: tool, body: { type: "run.started", causedBy: 1 } } as SessionEvent];
  assert.deepEqual(jobsCutByRestart(again, MAIN_LANE, NOW), []);
  assert.deepEqual(jobsCutByRestart(waiting, MAIN_LANE, NOW + 25 * 3_600_000), []);
  // Another lane's jobs are not this one's.
  assert.deepEqual(jobsCutByRestart(waiting, "lx", NOW), []);
});

test("a Mac renamed by a clash on its network is still the same computer, and its lanes come back after a restart", () => {
  assert.equal(machineKey("Aruns-Mac-Studio-5"), machineKey("ArunsMacStudio"));
  assert.ok(sameMachine("ArunsMacStudio", "Aruns-Mac-Studio-5"));
  assert.ok(sameMachine("arun-mbp.local", "Arun-MBP (2)"));
  assert.ok(!sameMachine("ArunsMacStudio", "mac-mini"));
  assert.ok(!sameMachine("studio", undefined));
  const state = { lanes: [], engines: { main: { tool: "claude", online: false, hostId: "local", cwd: "/w/edge", machine: "ArunsMacStudio" } } } as unknown as Parameters<typeof lanesToReattach>[0];
  assert.deepEqual(lanesToReattach(state, "local", "Aruns-Mac-Studio-5", null).map((l) => l.lane), [MAIN_LANE], "renamed: still this computer's lane");
  assert.deepEqual(lanesToReattach(state, "local", "mac-mini", null), [], "another computer's lane stays there");
});
