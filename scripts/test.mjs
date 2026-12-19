// `npm test`: every test file, or the ones named (`npm test -- test/a.test.ts`).
//
// The files are listed here rather than by a glob in package.json, because npm on Windows hands `test/*.test.ts` over as
// it is and nothing runs. At most six files run at once (fewer on a computer with fewer cores): every file starts its own server, Redis connections and runner
// processes, and with one per core (eleven here) about ten tests a run failed only from the load, each passing alone.
//
// Nothing can hang it: each test has three minutes (the slowest real one took 35 s on a loaded laptop; a test that needs
// longer says so with its own `timeout`), and the whole run has FRIDAY_TEST_RUN_MIN minutes (25 by default), after which it
// and every process it started are stopped (scripts/test-group.mjs).
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createConnection, createServer } from "node:net";
import { runGroup, testEnv } from "./test-group.mjs";

/** Something listens on this port of this computer. */
const answers = (port) =>
  new Promise((ok) => {
    const s = createConnection({ host: "127.0.0.1", port });
    s.once("connect", () => (s.destroy(), ok(true)));
    s.once("error", () => ok(false));
    s.setTimeout(500, () => (s.destroy(), ok(false)));
  });
/** A port nothing uses now. */
const freePort = () =>
  new Promise((ok, no) => {
    const s = createServer();
    s.once("error", no);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

const named = process.argv.slice(2);
const tsx = fileURLToPath(import.meta.resolve("tsx/cli"));

// A `node_modules/node_modules` link that leads to another checkout's packages (an `ln -s` into the folder, cloned into every
// copy Friday makes) is where Node's ESM resolver looks first for anything a package imports: streamdown then loaded a second
// React, and 18 client tests failed with "Cannot read properties of null (reading 'useRef')" (2026-12-14). Said once, here.
const nested = "node_modules/node_modules";
if (existsSync(nested)) {
  const real = (p) => { try { return realpathSync(p); } catch { return p; } };
  if (real(nested) !== real("node_modules")) {
    console.error(`npm test: ${nested} links to ${real(nested)}, so packages here load a second copy of React from there. Remove the link (rm ${nested}) and run again.`);
    process.exit(1);
  }
}

// Six files at a time, in this order: the longest first, by what each took last time (test/file-times.mjs), and a file never
// timed before first of all. In alphabetical order a long file starting near the end held the run open while the other five
// slots sat idle.
const TIMES = "node_modules/.cache/friday-test-times.json";
const readJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return {}; } };
const known = readJson(TIMES);
const key = (f) => path.relative(process.cwd(), path.resolve(f)).split(path.sep).join("/");
const files = (named.length ? named : readdirSync("test").filter((f) => f.endsWith(".test.ts")).sort().map((f) => `test/${f}`))
  .map((f, i) => ({ f, i, ms: known[key(f)] ?? Infinity }))
  .sort((a, b) => b.ms - a.ms || a.i - b.i)
  .map((x) => x.f);
const timesOut = path.join(tmpdir(), `friday-test-times-${process.pid}.json`);

// The open-source edition's tests run on the in-memory Redis it runs on (test/redis-stand-in.mjs), when it has that file.
const standIn = existsSync("test/redis-stand-in.mjs") ? ["--import", "./test/redis-stand-in.mjs"] : [];
const env = testEnv();
// No REDIS_URL and nothing on 6379, the tests' default: a Redis of the run's own, thrown away after. Bringing threads together runs a
// plain `npm test` (thread-combine.ts), and every Redis test waited out the 25 minutes (2026-12-15).
let ownRedis = null;
if (!standIn.length && !env.REDIS_URL && !(await answers(6379))) {
  const port = await freePort();
  ownRedis = spawn("redis-server", ["--port", String(port), "--save", "", "--appendonly", "no"], { stdio: "ignore" });
  const started = await new Promise((ok) => {
    ownRedis.once("error", () => ok(false));
    const until = Date.now() + 5000;
    const look = async () => ((await answers(port)) ? ok(true) : Date.now() > until ? ok(false) : setTimeout(look, 100));
    void look();
  });
  if (!started) {
    ownRedis.kill();
    console.error("npm test needs Redis: set REDIS_URL, run one on 6379, or install redis-server so the run can start its own.");
    process.exit(1);
  }
  env.REDIS_URL = `redis://127.0.0.1:${port}`;
}
// Three minutes a test. Node before 24 puts the same limit on a whole file run in its own process, though: on the public Mac CI (Node
// 22, three cores) nine files that start Friday ran past three minutes and were cut off with every test in them (2026-12-16), so
// there a file has the ten minutes it had before.
const perTest = Number(process.versions.node.split(".")[0]) >= 24 ? 180_000 : 600_000;
// No more files at once than cores, between two and six: on the three-core public Mac CI six at a time left Fridays started in a
// process of their own more than 90 s from answering, and their tests failed only from the load (2026-12-16).
// FRIDAY_TEST_AT_ONCE sets it on a computer already busy with something else: the release export ran six at once beside other work and
// about fifty tests that start Friday timed out, each passing alone (2026-12-18).
const atOnce = Number(process.env.FRIDAY_TEST_AT_ONCE) || Math.min(6, Math.max(2, availableParallelism()));
const code = await runGroup(
  [tsx, "--import", "./test/css.mjs", ...standIn, "--test", "--test-force-exit", `--test-timeout=${perTest}`, `--test-concurrency=${atOnce}`, "--test-reporter=spec", "--test-reporter-destination=stdout", "--test-reporter=./test/file-times.mjs", `--test-reporter-destination=${timesOut}`, ...files],
  { env, minutes: Number(process.env.FRIDAY_TEST_RUN_MIN) || 25, label: "npm test (FRIDAY_TEST_RUN_MIN)" },
);
ownRedis?.kill();
const fresh = readJson(timesOut);
rmSync(timesOut, { force: true });
if (Object.keys(fresh).length) {
  try {
    mkdirSync(path.dirname(TIMES), { recursive: true });
    writeFileSync(TIMES, JSON.stringify({ ...known, ...fresh }));
  } catch {}
}
process.exit(code);
