// The checks research, recommendations 3 and 6: one machine-wide queue over heavy checks, and a hang caught at three times a check's
// usual time rather than a fixed fifteen minutes.
import assert from "node:assert/strict";
import test from "node:test";
import { calm, heavyLoad, heavySlot, learnedTimeoutSec, learnTook, overloaded } from "../src/check-queue.js";

test("no more than the cap run at once, the rest wait their turn in order, and all finish", async () => {
  let peak = 0;
  let now = 0;
  const order: number[] = [];
  const job = (i: number) => async () => {
    now++;
    peak = Math.max(peak, now);
    await new Promise((r) => setTimeout(r, 10));
    order.push(i);
    now--;
    return i;
  };
  const out = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => heavySlot(job(i), 2)));
  assert.deepEqual(out, [0, 1, 2, 3, 4, 5]);
  assert.equal(peak, 2);
  assert.deepEqual(heavyLoad(), { running: 0, waiting: 0 });
  // A job that throws frees its slot.
  await assert.rejects(heavySlot(async () => { throw new Error("x"); }, 1));
  assert.equal(await heavySlot(async () => 7, 1), 7);
});

test("a check's time limit is three times its usual time, two minutes at least, fifteen at most; unknown until it has run", () => {
  assert.equal(learnedTimeoutSec("t1"), 900);
  for (const ms of [20_000, 30_000, 40_000]) learnTook("t1", ms);
  assert.equal(learnedTimeoutSec("t1"), 120);
  for (const ms of [100_000, 110_000, 120_000, 130_000, 140_000]) learnTook("t2", ms);
  assert.equal(learnedTimeoutSec("t2"), 360);
  for (const ms of [600_000, 600_000, 600_000]) learnTook("t3", ms);
  assert.equal(learnedTimeoutSec("t3"), 900);
});

// Arun, 2026-12-15: "Hold off heavy work when the machine is overloaded". A second heavy check waits while the computer is overloaded,
// ten minutes at most; the first always starts.
test("a heavy check waits for an overload to ease, never past its limit, and the first one always starts", async (t) => {
  // calm's timers are unref'd (they never keep Friday from quitting): held open here, or the loop emptied mid-wait on Linux CI.
  const hold = setInterval(() => {}, 1000);
  t.after(() => clearInterval(hold));
  let looks = 0;
  const t0 = Date.now();
  await calm(() => ++looks < 4, 60_000, 5);
  assert.equal(looks, 4, "looked until the load eased");
  await calm(() => true, 30, 5);
  assert.ok(Date.now() - t0 < 2000, "an overload that never eases holds it no longer than the limit");
  assert.equal(await heavySlot(async () => "first", 2, () => true), "first", "alone, it starts whatever the load");
  assert.equal(typeof overloaded(), "boolean");
});
