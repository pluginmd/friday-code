import assert from "node:assert/strict";
import { test } from "node:test";
import { handOnNow, handOnWhy, lastTask, type HandCtx } from "../src/client/ide/hand-on.js";
import { project, type LaneEngine, type SessionState } from "../src/session/projection.js";
import { MAIN_LANE, type ActorRef, type EventBody, type SessionEvent } from "../src/types.js";

/** Arun, 2026-11-20, wave 5: "Hand on to Codex now" on the column's bar: what it sends, in what order, and what it refuses. */
const maya: ActorRef = { id: "u-maya", name: "Maya Chen", kind: "human" };
const tool: ActorRef = { id: "engine", name: "Claude Code", kind: "agent" };
const engine = (over: Partial<LaneEngine>): LaneEngine => ({ tool: "claude", hostId: maya.id, hostName: "Maya Chen", cwd: "/w/api", online: true, sinceSeq: 0, mode: "edits", ...over }) as LaneEngine;

function session(running: boolean, extra: [ActorRef, EventBody, string?][] = []): { state: SessionState; events: SessionEvent[] } {
  const rows: [ActorRef, EventBody, string?][] = [
    [maya, { type: "session.created", title: "t", ownerId: maya.id, ownerName: maya.name }],
    [maya, { type: "instruction", text: "Refactor the billing module.", interrupt: false }],
    [tool, { type: "run.started", causedBy: 2 }],
    ...(running ? [] : [[tool, { type: "run.ended", outcome: "done" } as EventBody] as [ActorRef, EventBody]]),
    ...extra,
  ];
  const events = rows.map(([actor, body, lane], i) => ({ seq: i + 1, ts: 1000 + i, actor, body, ...(lane ? { lane } : {}) }) as SessionEvent);
  const s = project("s", events);
  return { state: { ...s, engines: { [MAIN_LANE]: engine({}) } } as SessionState, events };
}

const sent: Record<string, unknown>[] = [];
function ctx(state: SessionState, events: SessionEvent[], o: { onSend?: (c: Record<string, unknown>) => void } = {}): HandCtx {
  return {
    identity: { id: "u-maya", name: "Maya Chen" } as never,
    state,
    events,
    sid: "s",
    invite: "inv",
    send: async (c) => (sent.push(c), o.onSend?.(c), { ok: true }),
  };
}

test("the task is what a person last asked the lane, not a nudge, an approval or an earlier hand-off", () => {
  const { events } = session(true, [
    [maya, { type: "instruction", text: "keep going", interrupt: false, keepGoing: true } as EventBody],
    [maya, { type: "instruction", text: "  ", interrupt: false }],
  ]);
  assert.equal(lastTask(events, MAIN_LANE), "Refactor the billing module.");
  assert.equal(lastTask(events, "nobody"), "");
});

// Arun, 2026-12-16: "the threads dont need to be confined to one tool": a one-agent thread's agent changes tool in place.
test("a running tool is stopped first, the same lane starts again as the other tool, and the task goes to it with why", async () => {
  sent.length = 0;
  const { state, events } = session(true);
  let live = state;
  const c = ctx(state, events, {
    onSend: (cmd) => {
      if (cmd.type === "run.cancel") live = { ...live, run: { ...live.run, status: "idle" } } as SessionState;
    },
  });
  const started: Record<string, unknown>[] = [];
  const never = (async () => assert.fail("no lane of its own")) as never;
  const r = await handOnNow(() => ({ ...c, state: live }), never, { from: MAIN_LANE, tool: "codex" }, async (body) => started.push(JSON.parse(body) as Record<string, unknown>));
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(sent.map((s) => s.type), ["run.cancel", "instruct"], "no second lane, no driver swap");
  assert.equal(started.length, 1);
  assert.equal(started[0]!.lane, MAIN_LANE, "started again on the same lane");
  assert.equal(started[0]!.tool, "codex");
  assert.equal(started[0]!.cwd, "/w/api");
  const hand = sent[1]!;
  assert.equal(hand.lane, MAIN_LANE);
  assert.equal(hand.text, `${handOnWhy("Claude Code", "Codex")}\n\nRefactor the billing module.`);
  assert.equal(handOnWhy("Claude Code", "Codex"), "Claude Code was heading for its usage limit, so the work moves to Codex before it stops.");
});

test("its copy's source goes with it, and the other tool's account never does", async () => {
  sent.length = 0;
  const base = session(false);
  const state = { ...base.state, engines: { [MAIN_LANE]: engine({ copyOf: "/w/main", account: { id: "acc-1" } as never, shared: true }) } } as SessionState;
  const started: Record<string, unknown>[] = [];
  await handOnNow(() => ctx(state, base.events), (async () => assert.fail("no lane")) as never, { from: MAIN_LANE, tool: "codex" }, async (body) => started.push(JSON.parse(body) as Record<string, unknown>));
  assert.equal(started[0]!.copyOf, "/w/main", "Apply still knows where its work goes back");
  assert.equal(started[0]!.share, true);
  assert.equal(started[0]!.account, undefined, "Claude Code's sign-in isn't Codex's");
  assert.deepEqual(sent.map((s) => s.type), ["instruct"], "nothing running: nothing to stop");
});

test("never to the same tool, never with nothing to hand, and a tool that didn't start says the one before was stopped", async () => {
  sent.length = 0;
  const { state, events } = session(true);
  const never = (async () => assert.fail("not brought in")) as never;
  const same = await handOnNow(() => ctx(state, events), never, { from: MAIN_LANE, tool: "claude" });
  assert.equal(same.ok, false);
  assert.match(same.error!, /sign-ins of one tool/);
  const blank = session(true);
  const empty = await handOnNow(() => ctx(blank.state, blank.events.filter((e) => e.body.type !== "instruction")), never, { from: MAIN_LANE, tool: "codex" });
  assert.match(empty.error!, /no task to hand on/);
  assert.deepEqual(sent, [], "nothing stopped for either");
  const failed = await handOnNow(() => ctx(state, events), never, { from: MAIN_LANE, tool: "codex" }, async () => {
    throw new Error("not signed in");
  });
  assert.equal(failed.ok, false);
  assert.match(failed.error!, /Codex didn't start: not signed in\. Claude Code was stopped, so press again/);
});

test("a second hand-on carries the task the tool was itself handed", () => {
  const { events } = session(true, [[{ id: "agent", name: "Claude Code", kind: "agent" } as never, { type: "instruction", text: "Carry on with the billing refactor", interrupt: false, handoff: { fromLane: MAIN_LANE, fromName: "Claude Code", toName: "Codex", reason: "r", carried: [] } } as EventBody, "lx"]]);
  assert.equal(lastTask(events, "lx"), "Carry on with the billing refactor");
});
