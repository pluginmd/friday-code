// Whose answer counts (spec 28 behaviour 3): in a crew room with several people, only the person whose message started the run
// answers its go-ahead; the others are told whose it is. Friday's own yes for a rule (goahead.trusted) is not a person's.
import assert from "node:assert/strict";
import test from "node:test";
import { Redis } from "ioredis";
import { SessionCore } from "../src/session/core.js";
import { SessionStore } from "../src/session/store.js";

const ada = { id: "u-ada", name: "Ada Lee" };
const bob = { id: "u-bob", name: "Bob Ray" };

async function room(t: { after: (f: () => Promise<void>) => void }, team: boolean, withRule = false) {
  const redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
  const prefix = `mpatest:${Math.random().toString(36).slice(2, 10)}:`;
  t.after(async () => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    redis.disconnect();
  });
  const store = new SessionStore(redis, prefix);
  const core = new SessionCore(store, () => {});
  await store.create("s1", "Crew", { ...ada, role: "owner" }, team ? { team: true } : {}, "w");
  await store.append("s1", { ...bob, kind: "human" }, { type: "member.joined", role: "owner" });
  // Bob's message started the run.
  const said = await store.append("s1", { ...bob, kind: "human" }, { type: "instruction", text: "send the summary", interrupt: false });
  assert.ok(said.ok);
  await store.append("s1", { id: "friday", name: "Friday", kind: "system" }, { type: "run.started", causedBy: said.seq });
  await store.append("s1", { id: "agent:ivy", name: "Ivy", kind: "agent" }, { type: "engine.approval", id: "k1", scope: "commands", items: ["gh issue comment 1 --repo a/b --body x"], guard: "outside" });
  if (withRule) await store.append("s1", { id: "friday", name: "Friday", kind: "system" }, { type: "goahead.trusted", id: "k1", tag: "outside", name: "Ivy", rule: "Ivy may comment on GitHub in a/b without asking" });
  return { core, store };
}

test("in a crew room with two people, only the requester answers", async (t) => {
  const { core, store } = await room(t, true);
  const no = await core.handle("s1", ada, { type: "approval.answer", id: "k1", approve: true });
  assert.equal(no.ok, false);
  assert.ok(!no.ok && no.error === "Only Bob can answer this.", no.ok ? "" : no.error);
  assert.equal((await store.state("s1")).approvals.main?.id, "k1", "still waiting");
  const yes = await core.handle("s1", bob, { type: "approval.answer", id: "k1", approve: true });
  assert.ok(yes.ok, yes.ok ? "" : yes.error);
});

test("Friday's own yes for a rule is not held to it, and a room of one is as it was", async (t) => {
  const withRule = await room(t, true, true);
  assert.ok((await withRule.core.handle("s1", ada, { type: "approval.answer", id: "k1", approve: true })).ok);
  const plain = await room(t, false);
  assert.ok((await plain.core.handle("s1", ada, { type: "approval.answer", id: "k1", approve: true })).ok, "not a crew room: the usual rules");
});

test("once the requester has left the room, the owner answers it (N-021)", async (t) => {
  const { core, store } = await room(t, true);
  const gone = await store.append("s1", { ...ada, kind: "human" }, { type: "member.removed", userId: bob.id, name: bob.name });
  assert.ok(gone.ok);
  const yes = await core.handle("s1", ada, { type: "approval.answer", id: "k1", approve: true });
  assert.ok(yes.ok, yes.ok ? "" : yes.error);
});
