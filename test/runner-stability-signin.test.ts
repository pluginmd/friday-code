import assert from "node:assert/strict";
import test from "node:test";
import { finishLogin, loginPending, startLogin } from "../src/runner/terminal.js";
import { pipeShell } from "../src/runner/terminals.js";

/**
 * A sign-in whose CLI can't be started, or that stopped reading before the code arrived, and a plain shell whose input is gone,
 * must neither crash the runner nor read as still waiting. Stand-ins only.
 */

const unix = process.platform !== "win32";

async function noCrash(fn: () => Promise<void>): Promise<string[]> {
  const seen: string[] = [];
  const on = (e: Error) => seen.push(e.message);
  process.on("uncaughtException", on);
  try {
    await fn();
    await new Promise((r) => setTimeout(r, 200));
  } finally {
    process.off("uncaughtException", on);
  }
  return seen;
}

test("a sign-in whose CLI can't be started isn't left waiting for twenty minutes", async () => {
  const started = await startLogin("stability:missing", ["/nonexistent/friday-login-stand-in", "login"], { waitMs: 2000 });
  assert.equal(started.url, undefined);
  assert.equal(loginPending("stability:missing"), false, "nothing is running: the card should say so, not spin");
  const done = await finishLogin("stability:missing", "123");
  assert.equal(done.ok, false);
});

test("handing a code to a sign-in that stopped reading is a failed sign-in, not a crash (EPIPE)", { skip: !unix }, async () => {
  const seen = await noCrash(async () => {
    const started = await startLogin("stability:deaf", [process.execPath, "-e", "process.stdin.destroy(); console.log('https://example.com/login'); setTimeout(() => process.exit(1), 800)"], { waitMs: 3000 });
    assert.equal(started.url, "https://example.com/login");
    await new Promise((r) => setTimeout(r, 200));
    const done = await finishLogin("stability:deaf", "x".repeat(200_000));
    assert.equal(done.ok, false);
  });
  assert.deepEqual(seen, []);
});

test("a pipe shell that can't be started ends instead of crashing", { skip: !unix }, async () => {
  const seen = await noCrash(async () => {
    const prev = process.env.SHELL;
    process.env.SHELL = "/nonexistent/friday-shell";
    const sh = pipeShell(process.cwd());
    if (prev === undefined) delete process.env.SHELL;
    else process.env.SHELL = prev;
    const code = await Promise.race([new Promise<number>((r) => sh.onExit((e) => r(e.exitCode))), new Promise<string>((r) => setTimeout(() => r("never ended"), 2000))]);
    assert.notEqual(code, "never ended");
  });
  assert.deepEqual(seen, []);
});
