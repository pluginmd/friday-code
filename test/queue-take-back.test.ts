import assert from "node:assert/strict";
import test from "node:test";
import { Redis } from "ioredis";
import { SessionCore } from "../src/session/core.js";
import { SessionStore } from "../src/session/store.js";
import { alreadyTaken, takeBack, withTakenBack } from "../src/client/queue-take-back.js";

/**
 * Taking a queued message back to the box, or back to edit (queue-take-back.ts): the server withdraws it only while it is still
 * queued, and the box is handed its words only after that, so a message the agent took meanwhile is never in two places.
 */

const ada = { id: "u-ada", name: "Ada" };
const bo = { id: "u-bo", name: "Bo" };

async function room(t: { after: (fn: () => unknown) => void }) {
  const redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
  const prefix = `mpatest:${Math.random().toString(36).slice(2, 10)}:`;
  t.after(async () => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    redis.disconnect();
  });
  const store = new SessionStore(redis, prefix);
  const core = new SessionCore(store, () => {});
  await store.create("s1", "t", { ...ada, role: "owner" }, {}, "w");
  const tool = { id: "engine:claude", name: "Ada's Claude Code", kind: "agent" as const };
  return { store, core, tool };
}

test("A message queued on a second agent is taken back to edit there, once, and the main queue is left alone", async (t) => {
  const { store, core, tool } = await room(t);
  assert.ok((await core.handle("s1", ada, { type: "lane.add", name: "Second", control: { kind: "open" }, trigger: { kind: "manual" }, own: true, engine: true })).ok);
  const lane = (await store.state("s1")).lanes[0]!.id;
  await store.append("s1", tool, { type: "engine.attached", engine: { tool: "claude", hostId: ada.id, hostName: "Ada", cwd: "/w", mode: "edits" } }, { lane });
  await store.append("s1", tool, { type: "run.started", causedBy: 1 }, { lane });
  const q = await core.handle("s1", ada, { type: "instruct", text: "and then the README", lane });
  assert.ok(q.ok && q.seq);

  const back = await core.handle("s1", ada, { type: "instruction.withdraw", seq: q.seq!, lane, toEdit: true });
  assert.equal(back.ok, true, (back as { error?: string }).error);
  const s = await store.state("s1");
  assert.ok(s.withdrawn.includes(q.seq!), "taken back");
  const ev = (await store.events("s1")).find((e) => e.body.type === "instruction.withdrawn");
  assert.deepEqual(ev?.body, { type: "instruction.withdrawn", seq: q.seq, toEdit: true }, "marked as taken back to edit, so the feed leaves it out");
  assert.equal(ev?.lane, lane, "on its own agent's lane");

  const again = await core.handle("s1", ada, { type: "instruction.withdraw", seq: q.seq!, lane });
  assert.equal(again.ok, false, "only once: a second press can't put it in the box twice");
  assert.ok(alreadyTaken((again as { error?: string }).error));
});

test("A queued message the agent already took can't be taken back: refused, with nothing written", async (t) => {
  const { store, core, tool } = await room(t);
  await store.append("s1", tool, { type: "engine.attached", engine: { tool: "claude", hostId: ada.id, hostName: "Ada", cwd: "/w", mode: "edits" } });
  assert.ok((await core.handle("s1", ada, { type: "instruct", text: "Refactor the cart" })).ok);
  await store.append("s1", tool, { type: "instructions.delivered", seqs: (await store.state("s1")).pendingInstructions });
  await store.append("s1", tool, { type: "run.started", causedBy: 1 });
  const q = await core.handle("s1", ada, { type: "instruct", text: "then the README" });
  assert.ok(q.ok && q.seq);
  await store.append("s1", tool, { type: "instructions.delivered", seqs: [q.seq!] });
  const before = (await store.events("s1")).length;
  const late = await core.handle("s1", ada, { type: "instruction.withdraw", seq: q.seq! });
  assert.equal(late.ok, false);
  assert.ok(alreadyTaken((late as { error?: string }).error), "said as already with the agent");
  assert.equal((await store.events("s1")).length, before, "nothing written");
});

test("Somebody who neither wrote it nor drives can't take another person's queued message back", async (t) => {
  const { store, core, tool } = await room(t);
  await store.append("s1", tool, { type: "engine.attached", engine: { tool: "claude", hostId: ada.id, hostName: "Ada", cwd: "/w", mode: "edits" } });
  await store.append("s1", tool, { type: "run.started", causedBy: 1 });
  const q = await core.handle("s1", ada, { type: "instruct", text: "then the README" });
  assert.ok(q.ok && q.seq);
  assert.equal((await core.handle("s1", bo, { type: "instruction.withdraw", seq: q.seq! })).ok, false);
  assert.ok((await store.state("s1")).pendingInstructions.includes(q.seq!), "still queued");
});

test("Words taken back go above a draft with a blank line between, the caret after them", () => {
  assert.deepEqual(withTakenBack("", "fix the cart"), { value: "fix the cart", caret: 12 });
  assert.deepEqual(withTakenBack("   ", "fix the cart"), { value: "fix the cart", caret: 12 });
  assert.deepEqual(withTakenBack("half a thought", "fix the cart"), { value: "fix the cart\n\nhalf a thought", caret: 12 });
  assert.deepEqual(withTakenBack("half a thought", ""), { value: "half a thought", caret: 0 });
});

test("A refused take-back leaves the box as it was and says so in one line; an Edit with no box to go to isn't sent", async () => {
  const notes: string[] = [];
  const sent: unknown[] = [];
  const refused = await takeBack({ seq: 4, lane: "main", text: "x", attachments: undefined, edit: false, from: null, send: async (c) => (sent.push(c), { ok: false, error: "That message has already been delivered, or was taken back." }), fileUrl: (id) => id, notify: (m) => notes.push(m) });
  assert.equal(refused, false);
  assert.deepEqual(notes, ["The agent already has that message, so it stays as sent."]);
  assert.deepEqual(sent, [{ type: "instruction.withdraw", seq: 4 }]);

  notes.length = 0;
  sent.length = 0;
  const edit = await takeBack({ seq: 5, lane: "l1", text: "x", attachments: undefined, edit: true, from: null, send: async (c) => (sent.push(c), { ok: true }), fileUrl: (id) => id, notify: (m) => notes.push(m) });
  assert.equal(edit, false);
  assert.deepEqual(sent, [], "no box on the page: nothing is withdrawn, so nothing is lost");
  assert.equal(notes.length, 1);
});
