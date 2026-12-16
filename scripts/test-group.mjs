// What `npm test` (scripts/test.mjs) and `npm run e2e` (e2e/run.ts) share: the environment a test runs in, and a run that can't
// outlive its time limit or leave a process behind.
import { spawn } from "node:child_process";

/**
 * The environment as a plain terminal has it. Run from inside Friday (an agent's terminal, a coding thread), the shell carries the
 * app's own edition, thread, workspace and accounts: with FRIDAY_EDITION=local or FRIDAY_MINE=1 every board posts as a proposal
 * waiting for the person's Start, and about fifty tests failed only there; FRIDAY_WORKSPACE_PATH tags every process a test starts
 * as the thread's own (runner/ports.ts); PUBLIC_DIR and CLIENT_DIR point the server at the installed app's prebuilt client;
 * CLAUDE_CONFIG_DIR at a real account. A test that wants an edition, a thread or a client sets it itself. Kept: the telemetry
 * switch and the suites' own FRIDAY_TEST_* knobs.
 */
export function testEnv(from = process.env) {
  const env = { ...from };
  for (const k of Object.keys(env)) if (k.startsWith("FRIDAY_") && k !== "FRIDAY_NO_TELEMETRY" && !k.startsWith("FRIDAY_TEST_")) delete env[k];
  for (const k of ["PUBLIC_DIR", "CLIENT_DIR", "CLAUDE_CONFIG_DIR"]) delete env[k];
  // A local Friday updates the coding tools installed on the computer two minutes after it starts (app.ts startToolUpdates): a
  // slow test was enough to update the person's real Claude Code or Codex. A test of the updates calls them itself.
  env.FRIDAY_NO_TOOL_UPDATES = "1";
  // Linked threads and heavy checks wait while the computer is overloaded (group-wire.ts): the load of whatever else runs here isn't
  // what a test checks, and on a busy machine it held a split's threads back. check-queue.test.ts tests the gate itself.
  env.FRIDAY_NO_LOAD_GATE = "1";
  // A person's message mid-turn waits a few seconds in the queue before it is steered in (engine/hub.ts steerHoldMs), for Edit and
  // Take back: the tests of steering are timed without it. steer-hold.test.ts tests the hold itself.
  env.FRIDAY_STEER_HOLD_MS = "0";
  return env;
}

/**
 * Runs `args` under node in a process group of its own and resolves with its exit code. When it ends, runs past `minutes` or is
 * stopped (Ctrl+C), every process in the group goes with it: no runner, fake CLI, server or browser a test started outlives the
 * run to load the next one. Past the limit the code is 1, whatever the run said.
 */
export function runGroup(args, { env, cwd, minutes, label }) {
  const win = process.platform === "win32";
  const child = spawn(process.execPath, args, { stdio: "inherit", env, cwd, detached: !win });
  const killAll = (sig) => {
    try {
      if (win) spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
      else process.kill(-child.pid, sig);
    } catch {}
  };
  return new Promise((resolve) => {
    let why = "";
    const stop = (reason) => {
      if (why) return;
      why = reason;
      killAll("SIGTERM");
      // What ignores SIGTERM is killed; the exit below then resolves.
      setTimeout(() => killAll("SIGKILL"), 5000).unref();
    };
    const limit = setTimeout(() => {
      console.error(`${label}: stopped after ${minutes} min; every process it started is stopped too.`);
      stop("time");
    }, minutes * 60_000);
    const onSignal = () => stop("signal");
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
    for (const sig of signals) process.on(sig, onSignal);
    child.on("exit", (code, signal) => {
      clearTimeout(limit);
      for (const sig of signals) process.off(sig, onSignal);
      // Done: anything a test left running in the group goes now, not with the next run.
      killAll("SIGKILL");
      resolve(why === "time" ? 1 : why === "signal" ? 130 : (code ?? (signal ? 1 : 0)));
    });
  });
}
