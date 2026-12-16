// The open-source edition's store saves only what changed (server perf, 2026-12-14). Every save, two seconds after any change while
// anything worked, read every key back one command at a time and stringified the whole store on the server's thread: 17.9 ms a
// save for a 3.5 MB data.json of 1,026 keys, ~8.5 ms of it on the thread. Each key's row is now kept until the key changes
// (kv.ts Rows): 10 ms a save, ~2 ms on the thread, the rest the disk's. What it writes must be exactly what writing every key
// would: checked here against a store that writes it all from nothing.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { localKV } from "../src/local/kv.js";

const sandbox = await mkdtemp(path.join(tmpdir(), "friday-server-perf-kv-"));
test.after(() => rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

type Row = { k: string; t: string; v: unknown; px?: number; at?: number; file?: string; n?: number; b?: number };
/** data.json's rows, a time to live said only as there or not (it counts down between two writes). */
const rowsOf = async (home: string) =>
  (JSON.parse(await readFile(path.join(home, "data.json"), "utf8")) as Row[]).map(({ px, at, ...r }) => ({ ...r, lives: px !== undefined && at !== undefined }));

test("a save from the rows kept since the last one writes what writing every key would, a change made during a save too", async (t) => {
  const home = path.join(sandbox, "kept");
  const kv = await localKV(home, 60_000);
  t.after(() => kv.close());
  const r = kv.redis;
  await r.set("friday:s", "one");
  await r.hset("friday:h", { a: "1", b: "2" });
  await r.rpush("friday:list", "x", "y");
  await r.sadd("friday:set", "p", "q");
  await r.zadd("friday:z", 1, "m", 2, "n");
  await r.set("friday:ttl", "soon", "PX", 600_000);
  await r.rpush("friday:{s1}:events", JSON.stringify({ seq: 1, body: { type: "note" } }));
  await kv.flush();
  const kept = kv.rows.size;
  assert.ok(kept >= 5, `every key without a time to live has its row kept: ${kept}`);
  // A change drops that key's row and no other.
  await r.hset("friday:h", "a", "changed");
  assert.equal(kv.rows.size, kept - 1, "only the changed key's row goes");
  await r.del("friday:s");
  await r.sadd("friday:set", "r");
  await r.pexpire("friday:z", 600_000); // a time to live added, the value as it was
  await r.set("friday:new", "fresh");
  await r.rpush("friday:{s1}:events", JSON.stringify({ seq: 2, body: { type: "note" } }));
  // A change landing while a save is under way is written by the next, never lost behind a kept row.
  const saving = kv.flush();
  await r.hset("friday:h", "late", "yes");
  await saving;
  await kv.flush();
  const got = await rowsOf(home);
  const byKey = new Map(got.map((x) => [x.k, x]));
  assert.deepEqual(byKey.get("friday:h")?.v, { a: "changed", b: "2", late: "yes" });
  assert.equal(byKey.has("friday:s"), false, "a deleted key is gone");
  assert.deepEqual(byKey.get("friday:set")?.v, ["p", "q", "r"]);
  assert.equal(byKey.get("friday:z")?.lives, true, "a time to live added later is written");
  assert.equal(byKey.get("friday:new")?.v, "fresh");
  assert.equal(byKey.get("friday:{s1}:events")?.n, 2, "a log's row is its index, as it stands now");

  // The same data written by a store that has kept nothing: row for row the same.
  const cold = path.join(sandbox, "cold");
  await cp(home, cold, { recursive: true });
  const kv2 = await localKV(cold, 60_000);
  t.after(() => kv2.close());
  assert.equal(kv2.rows.size, 0);
  await kv2.redis.set("friday:probe", "1");
  await kv2.redis.del("friday:probe");
  await kv2.flush();
  assert.deepEqual(await rowsOf(cold), got);
});

test("a save after a change to one key of 3,000 makes that one row again, not every row", async (t) => {
  const kv = await localKV(path.join(sandbox, "many"), 60_000);
  t.after(() => kv.close());
  for (let i = 0; i < 3000; i += 100) {
    const m = kv.redis.multi();
    for (let j = i; j < i + 100; j++) m.hset(`friday:row:${j}`, { title: `Session ${j}`, state: "done", at: String(1_700_000_000_000 + j), note: "x".repeat(200) });
    await m.exec();
  }
  let t0 = performance.now();
  await kv.flush();
  const whole = performance.now() - t0;
  assert.ok(kv.rows.size >= 3000, `the rows are kept: ${kv.rows.size}`);
  const each: number[] = [];
  for (let i = 0; i < 5; i++) {
    await kv.redis.hset("friday:row:7", "state", `step ${i}`);
    assert.equal(kv.rows.size >= 2999, true);
    t0 = performance.now();
    await kv.flush();
    each.push(performance.now() - t0);
  }
  t.diagnostic(`save of 3,000 keys: ${whole.toFixed(1)} ms writing every row, ${Math.min(...each).toFixed(1)} ms after a change to one (the rest the disk's)`);
  const saved = JSON.parse(await readFile(path.join(sandbox, "many", "data.json"), "utf8")) as Row[];
  assert.equal(saved.find((x) => x.k === "friday:row:7")?.v && (saved.find((x) => x.k === "friday:row:7")!.v as Record<string, string>).state, "step 4");
  assert.ok(kv.rows.size >= 3000, "made again and kept");
});
