import assert from "node:assert/strict";
import test from "node:test";
import { Prespawn, endTools, spawnCli } from "../src/runner/spawn-cli.js";

/**
 * A coding tool that can't be started, closes its stdin early, or leaves something running as it exits must not take the
 * runner down, hang whoever waits on it, or leave processes behind. Stand-in CLIs only (node -e), never a real model.
 */

const unix = process.platform !== "win32";
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const waitFor = async (ok: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  return ok();
};

/** Collects what would have been an uncaught exception (and crashed the runner) while `fn` runs. */
async function noCrash(fn: () => Promise<void>): Promise<Error[]> {
  const seen: Error[] = [];
  const on = (e: Error) => seen.push(e);
  // node:test reports an uncaught exception against the test; listening first keeps it to this assertion.
  process.on("uncaughtException", on);
  try {
    await fn();
    await new Promise((r) => setTimeout(r, 100));
  } finally {
    process.off("uncaughtException", on);
  }
  return seen;
}

test("a CLI that can't be started (moved by an update, deleted) ends with an exit, and nobody listening for errors isn't a crash", async () => {
  const seen = await noCrash(async () => {
    const child = spawnCli("/nonexistent/friday-stand-in-cli", ["--print"]);
    const code = await Promise.race([
      new Promise<number | null>((r) => child.once("exit", (c) => r(c))),
      new Promise<string>((r) => setTimeout(() => r("no exit"), 2000)),
    ]);
    assert.notEqual(code, "no exit", "whoever waits on its exit (askContext, a sign-in, a turn) waits for good otherwise");
    assert.notEqual(child.exitCode, null);
  });
  assert.deepEqual(seen.map((e) => e.message), []);
});

test("a kept next-turn process that can't be started doesn't crash the runner, and isn't handed to the next turn", async () => {
  const seen = await noCrash(async () => {
    const next = new Prespawn();
    next.start("/nonexistent/friday-stand-in-cli", ["exec"], {});
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(next.take("/nonexistent/friday-stand-in-cli", ["exec"], {}), null);
    next.close();
  });
  assert.deepEqual(seen.map((e) => e.message), []);
});

test("writing to a CLI that already closed its stdin is not a crash (EPIPE)", { skip: !unix }, async () => {
  const seen = await noCrash(async () => {
    const child = spawnCli(process.execPath, ["-e", "process.stdin.destroy(); setTimeout(() => {}, 1500)"]);
    await new Promise((r) => setTimeout(r, 400));
    // As finishLogin, askContext or a turn's prompt would, with nobody listening for the stdin's error.
    for (let i = 0; i < 20; i++) child.stdin!.write("x".repeat(70_000));
    await new Promise((r) => setTimeout(r, 300));
    child.kill("SIGKILL");
  });
  assert.deepEqual(seen.map((e) => e.message), []);
});

// A CLI that starts something (a dev server, an MCP server) and then ends, the way one answers Ctrl-C: what it started is
// still in its process group. Prints the pid of what it left.
const LEAVES_ONE = `const c = require("child_process").spawn("sleep", ["60"], { stdio: "ignore" }); console.log(c.pid); c.unref(); setTimeout(() => process.exit(0), 100);`;

async function leftBehind(): Promise<{ child: ReturnType<typeof spawnCli>; orphan: number }> {
  const child = spawnCli(process.execPath, ["-e", LEAVES_ONE]);
  let out = "";
  child.stdout!.on("data", (d: Buffer) => (out += d.toString()));
  await new Promise((r) => child.once("exit", r));
  const orphan = Number(out.trim());
  assert.ok(orphan > 0 && alive(orphan), "the stand-in left a process running");
  return { child, orphan };
}

test("Stop after the CLI itself is gone still ends what it started (its process group)", { skip: !unix }, async (t) => {
  const { child, orphan } = await leftBehind();
  t.after(() => alive(orphan) && process.kill(orphan, "SIGKILL"));
  // interrupt's SIGTERM at 4 s: the CLI answered Ctrl-C by exiting, its dev server did not.
  child.kill("SIGTERM");
  assert.equal(await waitFor(() => !alive(orphan), 3000), true, "the group's leftover was ended");
});

test("Friday quitting ends what a CLI left running after it exited", { skip: !unix }, async (t) => {
  const { orphan } = await leftBehind();
  t.after(() => alive(orphan) && process.kill(orphan, "SIGKILL"));
  await endTools(600);
  assert.equal(await waitFor(() => !alive(orphan), 2000), true, "still listed while its group lives, so the quit reaches it");
});

test("a Land or Release step that leaves something running in the background is over when its command is", { skip: !unix }, async (t) => {
  const { runStep } = await import("../src/runner/step-run.js");
  const { mkdtemp, readFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = await mkdtemp(path.join(tmpdir(), "friday-stability-step-"));
  // A server started for a check and left up: it still holds the step's output when the step's own shell exits.
  const run = runStep(dir, "echo started; sleep 30 & echo $! > bg.pid");
  t.after(async () => {
    const pid = Number(await readFile(path.join(dir, "bg.pid"), "utf8").catch(() => ""));
    if (pid > 0 && alive(pid)) process.kill(pid, "SIGKILL");
  });
  let limit: ReturnType<typeof setTimeout> | undefined;
  const r = await Promise.race([run.done, new Promise<"waiting">((res) => (limit = setTimeout(() => res("waiting"), 8000)))]);
  clearTimeout(limit);
  assert.notEqual(r, "waiting", "the step's result came, rather than after its 45-minute limit");
  if (r !== "waiting") {
    assert.equal(r.code, 0);
    assert.match(r.out, /started/);
  }
});

test("reading Claude Code's context isn't held up by a Claude Code that says a lot on stderr", { skip: !unix }, async (t) => {
  const { Runner } = await import("../src/runner/runner.js");
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = await mkdtemp(path.join(tmpdir(), "friday-stability-ctx-"));
  // More than a pipe holds (64 KB) on stderr before its answer: an MCP server's start-up log, warnings, a debug flag.
  const fake = path.join(dir, "fake-claude.mjs");
  await writeFile(fake, `process.stdin.resume(); process.stdin.on("end", () => { process.stderr.write("w".repeat(512 * 1024)); process.stdout.write(JSON.stringify({ type: "result", result: "no report", session_id: "s-1" }) + "\\n"); });`);
  const r = new Runner({ server: "http://127.0.0.1:1", session: "s", invite: "i", userId: "u", name: "n", actorToken: "t", tool: "claude", cwd: dir } as ConstructorParameters<typeof Runner>[0]);
  const i = r as unknown as { launch: unknown; askContext(): Promise<unknown>; mcpServers(): Promise<string[]> };
  i.launch = { command: process.execPath, prefix: [fake], env: {} };
  i.mcpServers = async () => [];
  t.after(() => r.stop());
  const t0 = Date.now();
  let limit: ReturnType<typeof setTimeout> | undefined;
  const got = await Promise.race([i.askContext().then(() => "answered", () => "answered"), new Promise<string>((res) => (limit = setTimeout(() => res("held"), 10_000)))]);
  clearTimeout(limit);
  assert.equal(got, "answered", "not held until its sixty-second kill");
  assert.ok(Date.now() - t0 < 10_000);
});
