// The session store stays quick to read with many sessions cached (server perf, 2026-12-14). Once one long session in use kept the
// cache over its budget, every read of any session copied and sorted every cached session to look for one to let go, and found
// none: with 3,000 sessions cached a read cost 108 µs of the store's own work against 5 µs with 30 (450 µs against 150 on Redis,
// its round trip included). The pass is now
// skipped until the first session in use could cool, so a read costs about the same however many are cached; and the cache still
// lets go of what has cooled.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Redis } from "ioredis";
import RedisMock from "ioredis-mock";
import { sessionKeys } from "../src/session/keys.js";
import { SessionStore } from "../src/session/store.js";

/** Redis in this process, no network between: what a read costs is the store's own work. Each test its own prefixes. */
const redis = new (RedisMock as unknown as new () => Redis)();

const actor = { id: "a", name: "Agent", kind: "agent" };
/** A one-event log written as the store keeps it (seq first), without the append script: thousands are needed. */
const seed = async (prefix: string, sid: string) =>
  redis.rpush(sessionKeys(prefix, sid).events, JSON.stringify({ seq: 1, ts: Date.now(), actor, body: { type: "agent.message", text: "x".repeat(300), toolCalls: [] } }));
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

test("a read costs about the same with 3,000 sessions cached as with 30, the cache over its budget on sessions in use", { timeout: 120_000 }, async (t) => {
  // A tiny budget, so every cache is over it; read within the last minute, every session is in use and none can go.
  const make = async (prefix: string, n: number) => {
    const store = new SessionStore(redis, prefix, 1024, null, 60_000);
    for (let i = 0; i < n; i++) await seed(prefix, `s${i}`);
    for (let i = 0; i < n; i++) await store.events(`s${i}`);
    return store;
  };
  const few = await make("few:", 30);
  const many = await make("many:", 3000);
  assert.ok(many.cacheStats.bytes > 1024 && many.cacheStats.sessions === 3000, "over budget, everything still held");
  const read = async (store: SessionStore) => {
    const ts: number[] = [];
    for (let i = 0; i < 100; i++) {
      const t0 = performance.now();
      await store.state(`s${i % 30}`);
      ts.push(performance.now() - t0);
    }
    return med(ts);
  };
  // Alternated, so whatever else the machine does slows both alike.
  const a: number[] = [];
  const b: number[] = [];
  for (let round = 0; round < 5; round++) {
    a.push(await read(few));
    b.push(await read(many));
  }
  const [small, big] = [med(a), med(b)];
  t.diagnostic(`state(): ${(small * 1000).toFixed(0)} µs a read with 30 sessions cached, ${(big * 1000).toFixed(0)} µs with 3,000`);
  assert.ok(
    big <= 3 * small + 0.05,
    `A read costs ${(big * 1000).toFixed(0)} µs with 3,000 sessions cached against ${(small * 1000).toFixed(0)} µs with 30 (budget 3× and 50 µs): something per read goes over every cached session. Look at SessionStore.evict (stuckUntil).`,
  );
});

test("over budget, the cache still lets go of sessions' events once they have cooled", async () => {
  const hotMs = 150;
  const store = new SessionStore(redis, "cool:", 2048, null, hotMs);
  for (let i = 0; i < 40; i++) await seed("cool:", `s${i}`);
  for (let i = 0; i < 40; i++) await store.events(`s${i}`);
  const held = store.cacheStats.bytes;
  assert.ok(held > 2048, "over budget while every session is in use");
  // Reads of one session meanwhile change nothing: the rest are still in use.
  for (let i = 0; i < 20; i++) await store.state("s0");
  assert.equal(store.cacheStats.bytes, held, "nothing in use let go");
  await new Promise((r) => setTimeout(r, hotMs + 50));
  await store.state("s0");
  assert.ok(store.cacheStats.bytes <= 2048, `cooled, they go: ${store.cacheStats.bytes} bytes still held against a budget of 2,048`);
  // And what went is read back when it is asked for.
  assert.equal((await store.events("s7")).length, 1);
});
