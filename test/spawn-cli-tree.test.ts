import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import test from "node:test";
import { execCli, spawnCli } from "../src/runner/spawn-cli.js";

/**
 * Stopping a CLI ends what it started (audit 2026-12-13, P1-3): only the CLI's own pid was signalled on macOS and Linux, so a
 * dev server, a test run or an MCP server it had started ran on after Stop or a hang kill, holding ports and memory.
 */
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gone = async (pid: number, ms = 3000) => {
  for (const until = Date.now() + ms; Date.now() < until; ) {
    if (!alive(pid)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !alive(pid);
};
/** A CLI that starts a long-running child and tells us its pid. */
const parentOfSleeper = () => {
  const cli = spawnCli("sh", ["-c", "sleep 300 & echo $!; wait"]);
  const pid = new Promise<number>((resolve) => createInterface({ input: cli.stdout! }).once("line", (l) => resolve(Number(l))));
  return { cli, pid };
};

test("ending a CLI ends the processes it started", { skip: process.platform === "win32" }, async (t) => {
  for (const sig of ["SIGTERM", "SIGKILL"] as const) {
    const { cli, pid } = parentOfSleeper();
    const child = await pid;
    t.after(() => alive(child) && process.kill(child, "SIGKILL"));
    assert.ok(alive(child), "the child is running");
    cli.kill(sig);
    assert.ok(await gone(child), `${sig}: the CLI's child ended with it`);
  }
});

test("a CLI that times out in execCli is ended with what it started, even one that ignores SIGTERM", { skip: process.platform === "win32" }, async () => {
  const started = Date.now();
  const r = await execCli("sh", ["-c", "trap '' TERM; sleep 300 & echo $! >&2; wait"], { timeoutMs: 300 });
  assert.equal(r.code, -1);
  const child = Number(r.stderr.trim());
  assert.ok(child > 0);
  assert.ok(await gone(child), "the stubborn child is gone too");
  assert.ok(Date.now() - started < 8000, "within a few seconds");
});
