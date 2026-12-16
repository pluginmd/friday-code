import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { localKV } from "../src/local/kv.js";

/**
 * A crash keeps the session events Friday already had (audit 2026-12-13, P1-8): logs were written only with the whole save,
 * two seconds after a change, so a crash in between lost the newest events, and the restart reasoned from a log without them.
 */
const tsx = fileURLToPath(import.meta.resolve("tsx/cli"));
const LOG = "friday:{s1}:events";

test("session events reach their file within a moment, so a crash keeps them", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-kv-crash-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  // Saved once, as a running Friday would have been.
  const kv = await localKV(home, 60_000);
  await kv.redis.rpush(LOG, "e1", "e2");
  await kv.redis.set("friday:{s1}:title", "x");
  await kv.close();
  // Another run adds events, then is killed outright well inside the two seconds a whole save waits.
  const script = `
    const { localKV } = await import(${JSON.stringify(path.resolve("src/local/kv.ts"))});
    const kv = await localKV(${JSON.stringify(home)}, 2000);
    await kv.redis.rpush(${JSON.stringify(LOG)}, "e3", "e4");
    setTimeout(() => process.stdout.write("added\\n"), 600);
  `;
  const child = spawn(process.execPath, [tsx, "--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((resolve, reject) => {
    child.stdout.on("data", (d: Buffer) => String(d).includes("added") && resolve());
    child.once("exit", (c) => reject(new Error(`exited early: ${c}`)));
  });
  child.removeAllListeners("exit");
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGKILL");
  await gone;
  const again = await localKV(home, 60_000);
  t.after(() => again.close());
  assert.deepEqual(await again.redis.lrange(LOG, 0, -1), ["e1", "e2", "e3", "e4"], "the events added before the crash");
});
