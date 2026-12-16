// An idle Friday stays idle (server perf, 2026-12-14): every 20 seconds, for as long as it was open, the look after Friday's own
// Tailscale (tailnet-builtin.ts keepBuiltin) asked whether Tailscale was installed by running `tailscale version`, up to four of
// them (on a Mac one is a script that opens Tailscale's app: 33 ms warm, 123 ms cold), or, in a build without its own Tailscale,
// tried to start what isn't there and said it couldn't. Now an installed one is believed for a few minutes, and a build with
// nothing to start says so once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BuiltinTailnet, keepBuiltin } from "../src/local/tailnet-builtin.js";

const kv = { get: async () => null };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("with Tailscale installed, it is asked about once in a while, not at every look", async (t) => {
  process.env.FRIDAY_BUILTIN_TAILNET = "1";
  t.after(() => delete process.env.FRIDAY_BUILTIN_TAILNET);
  let asked = 0;
  let started = 0;
  const b = { running: false, available: true, start: async () => void started++, stop: () => {}, status: async () => ({}), expose: async () => {} } as unknown as BuiltinTailnet;
  const stop = keepBuiltin(b, { kv, installed: async () => (asked++, true), devicePort: async () => null, everyMs: 10 });
  await stop.first;
  await wait(300);
  stop();
  // About thirty looks: before, thirty-odd `tailscale version` runs.
  assert.ok(asked <= 2, `Tailscale was asked about ${asked} times in 30 looks (budget 2): each is a process started`);
  assert.equal(started, 0, "Friday's own never starts beside it");
});

test("believed installed only for a while: asked again after it, and one installed meanwhile is found at the next look", async (t) => {
  process.env.FRIDAY_BUILTIN_TAILNET = "1";
  t.after(() => delete process.env.FRIDAY_BUILTIN_TAILNET);
  let installed = false;
  let asked = 0;
  let started = 0;
  const b = { running: false, available: true, start: async () => void started++, stop: () => {}, status: async () => ({}), expose: async () => {} } as unknown as BuiltinTailnet;
  const stop = keepBuiltin(b, { kv, installed: async () => (asked++, installed), devicePort: async () => null, everyMs: 20, installedMs: 100 });
  await stop.first;
  await wait(80);
  const tries = started;
  assert.ok(tries >= 2, "not installed: Friday's own is started at the looks, as before");
  installed = true;
  await wait(60);
  const after = started;
  const at = asked;
  await wait(300);
  stop();
  assert.equal(started, after, "installed now: not started again");
  assert.ok(asked - at >= 1 && asked - at <= 5, `asked again once its word ran out, not every look: ${asked - at} times in 300 ms`);
});

test("a build without its own Tailscale says it can't start it once, not at every look", async (t) => {
  process.env.FRIDAY_BUILTIN_TAILNET = "1";
  t.after(() => delete process.env.FRIDAY_BUILTIN_TAILNET);
  const b = new BuiltinTailnet({ dir: "/nonexistent", bin: null });
  assert.equal(b.available, false);
  const said: string[] = [];
  let asked = 0;
  const stop = keepBuiltin(b, { kv, installed: async () => (asked++, false), devicePort: async () => null, everyMs: 10, log: (l) => said.push(l) });
  await stop.first;
  await wait(300);
  stop();
  assert.equal(said.filter((l) => l.startsWith("couldn't start")).length, 1, `said once: ${JSON.stringify(said)}`);
  assert.ok(asked <= 2, `Tailscale asked about ${asked} times with nothing to start either way`);
});
