import assert from "node:assert/strict";
import { test } from "node:test";
import { Clock } from "../src/clock.js";

test("a tick slower than its period is never run twice at once, a failure is logged by name, and stop ends every job", async () => {
  const errors: string[] = [];
  const clock = new Clock((name) => errors.push(name));
  let running = 0;
  let most = 0;
  let runs = 0;
  clock.every("slow", 5, async () => {
    running++;
    most = Math.max(most, running);
    runs++;
    await new Promise((r) => setTimeout(r, 30));
    running--;
  });
  clock.every("broken", 5, () => {
    throw new Error("no");
  });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(most, 1, "one at a time");
  assert.ok(runs >= 2, "and it keeps going");
  assert.ok(errors.includes("broken"));
  assert.deepEqual(clock.names().sort(), ["broken", "slow"]);
  clock.stop();
  const after = runs;
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(runs <= after + 1, "stopped");
  assert.deepEqual(clock.names(), []);
});
