// A thread moved between your computers (src/thread-moves.ts; orchestration across computers, 2026-12-18): kept in Redis so it
// outlives a restart, only the computer it moved to may hold its lane, and one move at a time per thread.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Redis } from "ioredis";
import { staleAttach, ThreadMoves } from "../src/thread-moves.js";

const OLD = "0123456789abcdef";
const NEW = "fedcba9876543210";

test("a runner from the computer a thread moved off is turned away; the one it moved to, or this computer, isn't", () => {
  const rec = { sid: "s1", lane: "main", from: OLD, to: NEW, at: 1 };
  assert.equal(staleAttach(null, OLD), null, "never moved");
  assert.equal(staleAttach(rec, NEW), null);
  assert.match(staleAttach(rec, OLD)!, /moved to another computer/);
  assert.ok(Buffer.byteLength(staleAttach(rec, OLD)!) <= 123, "fits a close reason");
  assert.match(staleAttach(rec, "")!, /moved/, "this computer's runner isn't where it moved");
  assert.equal(staleAttach({ ...rec, to: "" }, ""), null, "moved back here");
});

test("moves are kept through a restart, found by the computer they left, and one move holds a thread at a time", async () => {
  const redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
  const prefix = `test-moves-${randomUUID().slice(0, 8)}:`;
  try {
    const moves = new ThreadMoves(redis, prefix);
    await moves.record({ sid: "s1", lane: "main", from: OLD, to: NEW, at: 1 });
    await moves.record({ sid: "s2", lane: "main", from: NEW, to: "", at: 2 });
    // A new ThreadMoves (Friday started again) reads the same.
    const again = new ThreadMoves(redis, prefix);
    assert.deepEqual((await again.get("s1", "main"))?.to, NEW);
    assert.deepEqual((await again.from([OLD])).map((r) => r.sid), ["s1"]);
    await again.markStopped((await again.get("s1", "main"))!);
    assert.equal((await again.from([OLD])).length, 0, "told once");
    assert.ok(await again.get("s1", "main"), "still turns its runner away");
    await again.dropSession("s1");
    assert.equal(await again.get("s1", "main"), null);
    await again.restore("s2", "main", null);
    assert.equal(await again.get("s2", "main"), null, "a move that didn't happen leaves nothing");

    const a = await moves.lock("s1");
    assert.ok(a);
    assert.equal(await moves.lock("s1"), null, "a second move waits");
    assert.deepEqual(await moves.moving(), ["s1"]);
    assert.equal(await moves.busy("s1"), true);
    assert.equal(await moves.busy("s2"), false);
    assert.equal(await moves.settled(300, 50), false, "still moving");
    await moves.unlock("s1", "not-the-token");
    assert.equal(await moves.lock("s1"), null, "only its own token lets it go");
    setTimeout(() => void moves.unlock("s1", a!), 100);
    assert.equal(await moves.settled(3_000, 50), true);
    assert.ok(await moves.lock("s1"));
  } finally {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    redis.disconnect();
  }
});
