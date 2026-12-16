// Chaos for the open-source edition's own store (src/local/kv.ts, src/local/start.ts), end to end through startLocal and its API:
// what a person did is still there after each bad day, Friday carries on by itself, and the page is told the truth. Builds on
// test/bad-days.test.ts (two Fridays on one folder, quit at once, a stale lock, a cut log, a full disk under a log), which this
// doesn't repeat:
//
// - The server killed (SIGKILL) mid-run, after it said yes to what was sent, and started again.
// - The disk full while data.json itself is saved (not a log): the file on disk stays the last whole one, saving recovers by itself.
// - data.json corrupt with data.json.bak beside it; and both corrupt.
// - Clock skew: the wall clock moved back mid-session; and a running Friday's lock read by a second start whose clock moved.
// - 200 threads with a 20,000-event session and a restart that finds coding tools attached from a Friday that is gone.
//
// No coding tool starts and nothing leaves this computer.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

process.env.FRIDAY_NO_TELEMETRY = "1";
process.env.FRIDAY_RELAY = "off";
process.env.FRIDAY_NO_TOOL_UPDATES = "1";
process.env.FRIDAY_LOCAL_RUNNER = "0";

// ── A Friday in a process of its own, for the tests that kill or stop it ─────────────────────────────────────────────────────────
// Says READY with its address, pid and key once it listens, and nothing else: it is killed, never asked to quit.
if (process.env.FRIDAY_CHAOS_CHILD) {
  const { startLocal } = await import("../src/local/start.js");
  const f = await startLocal({ home: process.env.FRIDAY_CHAOS_CHILD, port: 0 });
  process.stdout.write(`READY ${f.url} ${process.pid} ${f.key}\n`);
  setInterval(() => {}, 60_000);
} else {
  await main();
}

async function main() {
  const { startLocal, takeLock, FridayAlreadyOpen } = await import("../src/local/start.js");
  const { logFile } = await import("../src/local/logs.js");

  const sandbox = mkdtempSync(path.join(tmpdir(), "friday-chaos-store-"));
  process.env.HOME = process.env.USERPROFILE = path.join(sandbox, "person");
  let n = 0;
  const freshHome = () => path.join(sandbox, `home-${++n}`, ".friday");
  const opened: { close(): Promise<void> }[] = [];
  const children: ChildProcess[] = [];
  /** The Fridays started in processes of their own, by their own pid: tsx runs each in a process under the one spawned. */
  const inner = new Set<number>();
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  test.after(async () => {
    for (const pid of inner) if (alive(pid)) process.kill(pid, "SIGKILL");
    for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL");
    for (const f of opened) await f.close().catch(() => {});
    rmSync(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const keys = new Map<string, string>();
  const start = async (home: string) => {
    const f = await startLocal({ home, port: 0 });
    opened.push(f);
    keys.set(f.url, f.key);
    return f;
  };

  async function call<T>(url: string, p: string, method = "GET", json?: unknown): Promise<T> {
    const r = await fetch(`${url}${p}`, { method, headers: { "Content-Type": "application/json", "x-friday-local": "1", "x-friday-key": keys.get(url) ?? "" }, ...(json === undefined ? {} : { body: JSON.stringify(json) }), signal: AbortSignal.timeout(30_000) });
    const text = await r.text();
    assert.ok(r.ok, `${method} ${p}: ${r.status} ${text.slice(0, 300)}`);
    return JSON.parse(text) as T;
  }
  type Session = { sid: string; invite: string };
  const newSession = async (url: string, title: string): Promise<Session> => {
    const made = await call<{ sessionId: string; invites: { owner: string } }>(url, "/api/sessions", "POST", { title });
    return { sid: made.sessionId, invite: made.invites.owner };
  };
  const q = (s: Session) => `invite=${encodeURIComponent(s.invite)}`;
  const say = (url: string, s: Session, text: string) => call<{ seq: number }>(url, `/api/sessions/${s.sid}/instruct?${q(s)}`, "POST", { text });
  type Ev = { seq: number; ts: number; body: { type: string; text?: string } };
  const history = async (url: string, s: Session, limit = 200) => (await call<{ events: Ev[] }>(url, `/api/sessions/${s.sid}/history?${q(s)}&limit=${limit}`)).events;
  const said = async (url: string, s: Session) => (await history(url, s)).filter((e) => e.body.type === "instruction").map((e) => e.body.text ?? "");
  type Saves = { failing?: { reason: string }; notice?: { kind: "copy" | "fresh"; kept?: string } };
  const saves = (url: string) => call<Saves>(url, "/api/local/saves");
  const until = async (what: string, ok: () => Promise<boolean>, ms = 15_000) => {
    const end = Date.now() + ms;
    while (!(await ok())) {
      if (Date.now() > end) assert.fail(`${what}: not within ${ms / 1000} s`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  /** A Friday in its own process on `home`: its address, pid and key, and the process to kill. */
  async function child(home: string): Promise<{ url: string; pid: number; proc: ChildProcess }> {
    const tsx = fileURLToPath(import.meta.resolve("tsx/cli"));
    const proc = spawn(process.execPath, [tsx, fileURLToPath(import.meta.url)], { env: { ...process.env, FRIDAY_CHAOS_CHILD: home }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    children.push(proc);
    let err = "";
    proc.stderr!.on("data", (d) => (err += String(d)));
    const lines = createInterface({ input: proc.stdout! });
    const m = await new Promise<RegExpExecArray>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`the Friday in its own process didn't start in 90 s:\n${err.slice(-2000)}`)), 90_000);
      lines.on("line", (l) => {
        const got = /^READY (\S+) (\d+) (\S*)$/.exec(l);
        if (got) (clearTimeout(timer), resolve(got));
      });
      proc.once("exit", (code) => (clearTimeout(timer), reject(new Error(`it exited (${code}):\n${err.slice(-2000)}`))));
    });
    keys.set(m[1]!, m[3]!);
    inner.add(Number(m[2]));
    return { url: m[1]!, pid: Number(m[2]), proc };
  }
  /** Gone at once, as a crash or a force quit leaves it: the Friday itself (not only tsx in front of it), with no chance to save. */
  const killed = async (c: { pid: number; proc: ChildProcess }) => {
    if (alive(c.pid)) process.kill(c.pid, "SIGKILL");
    await until("the killed Friday's process is gone", async () => !alive(c.pid), 10_000);
    if (c.proc.exitCode === null && c.proc.signalCode === null) c.proc.kill("SIGKILL");
  };

  // ── Killed mid-run ────────────────────────────────────────────────────────────────────────────────────────────────────────────

  test("killed (SIGKILL) a few seconds after the last change and started again: everything is there, and the dead one's lock is taken over", { timeout: 180_000 }, async () => {
    const home = freshHome();
    const first = await child(home);
    const s = await newSession(first.url, "Killed later");
    for (const w of ["one", "two", "three"]) await say(first.url, s, `Step ${w}`);
    // The save every two seconds has come round (data.json written after the change).
    const dataFile = path.join(home, "data.json");
    // A save moves data.json aside to .bak before the new one is renamed in, so for a moment there is none: read its time as one try.
    const savedAt = () => statSync(dataFile, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    await until("data.json written after the last change", async () => (await said(first.url, s)).length === 3 && savedAt() > Date.now() - 10_000, 20_000);
    await new Promise((r) => setTimeout(r, 3000));
    await killed(first);
    assert.ok(existsSync(path.join(home, "friday.lock")), "a killed Friday leaves its lock behind");

    const again = await start(home);
    try {
      assert.notEqual(again.already, true, "running.json of a dead Friday isn't believed");
      assert.deepEqual(await said(again.url, s), ["Step one", "Step two", "Step three"]);
      const mine = await call<{ sessions: { sid: string; title?: string }[] }>(again.url, "/api/sessions/mine");
      assert.equal(mine.sessions.find((x) => x.sid === s.sid)?.title, "Killed later");
      assert.equal(JSON.parse(readFileSync(path.join(home, "friday.lock"), "utf8")).pid, process.pid);
      // Carries on: a new message lands after what was there.
      await say(again.url, s, "Step four");
      assert.deepEqual(await said(again.url, s), ["Step one", "Step two", "Step three", "Step four"]);
    } finally {
      await again.close();
    }
  });

  // BUG (chaos 2026-12-14): an instruction the server said yes to (200 with its seq) lives only in memory until the next save,
  // up to two seconds later (kv.ts localKV saveMs 2000, start.ts:279). A crash, a force quit or a power cut in that window loses
  // it although the person saw it sent. Expected: an acknowledged event is appended to its log file before the yes, or at least
  // within a few hundred ms.
  test("killed (SIGKILL) right after the server said yes to a message: the message is there after the restart", { todo: "BUG: acknowledged events are only in memory for up to 2 s (src/local/kv.ts saveMs, src/local/start.ts:279); a crash in that window loses them" }, async () => {
    const home = freshHome();
    const first = await child(home);
    const s = await newSession(first.url, "Killed at once");
    await say(first.url, s, "Said before the crash");
    await killed(first);
    const again = await start(home);
    try {
      const mine = await call<{ sessions: { sid: string }[] }>(again.url, "/api/sessions/mine");
      assert.ok(mine.sessions.some((x) => x.sid === s.sid), "the session itself is in the list");
      assert.deepEqual(await said(again.url, s), ["Said before the crash"]);
    } finally {
      await again.close();
    }
  });

  test("the whole Friday paused for 8 s (a laptop lid closed) with a page open: on waking it answers, the page's live stream still works, and what is said then is saved", { timeout: 180_000, skip: process.platform === "win32" && "Windows has no SIGSTOP or SIGCONT to pause a process and wake it" }, async () => {
    const home = freshHome();
    const f = await child(home);
    const s = await newSession(f.url, "Lid closed");
    await say(f.url, s, "Before the lid closed");
    // The page's live line to the server (SaveBanner.tsx): server-sent events, told once as it opens and on every change.
    const stream = new AbortController();
    const r = await fetch(`${f.url}/api/local/saves/events`, { headers: { "x-friday-local": "1", "x-friday-key": keys.get(f.url) ?? "" }, signal: stream.signal });
    assert.ok(r.ok && r.body, `the live stream opened: ${r.status}`);
    let got = "";
    let ended = false;
    const reading = (async () => {
      const dec = new TextDecoder();
      try {
        for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) got += dec.decode(chunk);
      } catch {
        // Aborted at the end of the test.
      }
      ended = true;
    })();
    await until("the stream's first word", async () => got.includes("data:"), 10_000);

    process.kill(f.pid, "SIGSTOP");
    await new Promise((res) => setTimeout(res, 8000));
    process.kill(f.pid, "SIGCONT");

    try {
      await until("it answers again", async () => fetch(`${f.url}/api/info`, { signal: AbortSignal.timeout(2000) }).then((x) => x.ok, () => false), 20_000);
      await say(f.url, s, "After it woke");
      assert.deepEqual(await said(f.url, s), ["Before the lid closed", "After it woke"]);
      assert.equal(ended, false, "the page's live stream lived through the pause");
      // Saved by the next save round, as any other change.
      await new Promise((res) => setTimeout(res, 3500));
    } finally {
      stream.abort();
      await reading;
      await killed(f);
    }
    const again = await start(home);
    try {
      assert.deepEqual(await said(again.url, s), ["Before the lid closed", "After it woke"]);
    } finally {
      await again.close();
    }
  });

  // ── The disk full while data.json is saved ───────────────────────────────────────────────────────────────────────────────────

  test("a full disk while data.json is saved: the file on disk stays the last whole one, the page is told, and saving recovers by itself", { timeout: 90_000 }, async (t) => {
    const home = freshHome();
    let f = await start(home);
    t.after(() => {
      delete process.env.FRIDAY_TEST_WRITE_FAIL;
    });
    const s = await newSession(f.url, "Full disk on data.json");
    await say(f.url, s, "Before the disk filled");
    await f.close();
    f = await start(home);
    const dataFile = path.join(home, "data.json");
    const whole = readFileSync(dataFile, "utf8");

    process.env.FRIDAY_TEST_WRITE_FAIL = "data.json";
    const t2 = await newSession(f.url, "Made while the disk was full");
    await say(f.url, s, "While it was full");
    await until("saving says it is failing", async () => !!(await saves(f.url)).failing);
    assert.match((await saves(f.url)).failing!.reason, /disk is full|space/i);
    // On disk: the last whole file, never a half-written one; no temp files piling up.
    assert.equal(readFileSync(dataFile, "utf8"), whole, "data.json is still the last whole save");
    assert.doesNotThrow(() => JSON.parse(readFileSync(dataFile, "utf8")));
    // Meanwhile Friday reads as it was told.
    assert.deepEqual(await said(f.url, s), ["Before the disk filled", "While it was full"]);

    delete process.env.FRIDAY_TEST_WRITE_FAIL;
    await until("saving works again by itself", async () => !(await saves(f.url)).failing, 70_000);
    const temps = readdirSync(home).filter((x) => /^data\.json\..*(tmp|part)/i.test(x));
    assert.deepEqual(temps, [], "no half-written copies left beside it");
    await f.close();

    f = await start(home);
    try {
      assert.deepEqual(await said(f.url, s), ["Before the disk filled", "While it was full"]);
      const mine = await call<{ sessions: { sid: string; title?: string }[] }>(f.url, "/api/sessions/mine");
      assert.equal(mine.sessions.find((x) => x.sid === t2.sid)?.title, "Made while the disk was full");
    } finally {
      await f.close();
    }
  });

  // ── data.json corrupt ────────────────────────────────────────────────────────────────────────────────────────────────────────

  test("data.json corrupt with data.json.bak beside it: Friday opens the last good copy, keeps the broken one, and tells the page once", { timeout: 60_000 }, async () => {
    const home = freshHome();
    let f = await start(home);
    const s = await newSession(f.url, "Before the corruption");
    await say(f.url, s, "First");
    await f.close();
    // A second save, so data.json.bak is the first whole save and data.json the second.
    f = await start(home);
    await say(f.url, s, "Second");
    await f.close();
    const dataFile = path.join(home, "data.json");
    assert.ok(existsSync(`${dataFile}.bak`), "a last good copy is kept beside data.json");
    // Half of it, as a disk that lost the end of a write leaves it.
    const text = readFileSync(dataFile, "utf8");
    writeFileSync(dataFile, text.slice(0, Math.floor(text.length / 2)));

    f = await start(home);
    try {
      const st = await saves(f.url);
      assert.equal(st.notice?.kind, "copy", `the page is told the last good copy was opened: ${JSON.stringify(st)}`);
      // The session list and its log are there: the logs are their own files, so even what came after the copy is kept.
      const mine = await call<{ sessions: { sid: string; title?: string }[] }>(f.url, "/api/sessions/mine");
      assert.equal(mine.sessions.find((x) => x.sid === s.sid)?.title, "Before the corruption");
      assert.deepEqual(await said(f.url, s), ["First", "Second"]);
      const aside = readdirSync(home).filter((x) => x.startsWith("data.json.") && x !== "data.json.bak");
      assert.ok(aside.length >= 1, `the broken file is kept, not written over: ${readdirSync(home).join(", ")}`);
      // Seen once: the notice goes when the page says it showed it.
      await call(f.url, "/api/local/saves/seen", "POST", {});
      assert.equal((await saves(f.url)).notice, undefined);
      await say(f.url, s, "Third, after it opened the copy");
    } finally {
      await f.close();
    }
    f = await start(home);
    try {
      assert.equal((await saves(f.url)).notice, undefined, "not told again at the next start");
      assert.deepEqual(await said(f.url, s), ["First", "Second", "Third, after it opened the copy"]);
    } finally {
      await f.close();
    }
  });

  test("data.json and data.json.bak both corrupt: Friday starts fresh, keeps both, says so, and works", { timeout: 60_000 }, async () => {
    const home = freshHome();
    mkdirSync(home, { recursive: true });
    writeFileSync(path.join(home, "data.json"), '[{"k":"friday:x","t":"string","v":');
    writeFileSync(path.join(home, "data.json.bak"), "\u0000\u0000not json");
    const f = await start(home);
    try {
      const st = await saves(f.url);
      assert.equal(st.notice?.kind, "fresh", JSON.stringify(st));
      const kept = readdirSync(home).filter((x) => x.startsWith("data.json.") && x !== "data.json.bak");
      assert.ok(kept.length >= 2, `both broken files are kept beside it: ${readdirSync(home).join(", ")}`);
      const s = await newSession(f.url, "After both broke");
      await say(f.url, s, "Working");
      assert.deepEqual(await said(f.url, s), ["Working"]);
    } finally {
      await f.close();
    }
  });

  // ── Clock skew ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

  test("the wall clock moved back an hour mid-session (a sync after sleep): what is said keeps its order, and the restart reads it all", { timeout: 60_000 }, async (t) => {
    const home = freshHome();
    const realNow = Date.now;
    t.after(() => {
      Date.now = realNow;
    });
    let f = await start(home);
    const s = await newSession(f.url, "Clock skew");
    await say(f.url, s, "Before the clock moved");
    const skew = -3_600_000;
    Date.now = () => realNow() + skew;
    await say(f.url, s, "After the clock moved back");
    await say(f.url, s, "Later still");
    const ev = (await history(f.url, s)).filter((e) => e.body.type === "instruction");
    assert.deepEqual(
      ev.map((e) => e.body.text),
      ["Before the clock moved", "After the clock moved back", "Later still"],
      "in the order they were said, by seq, not by their clock",
    );
    assert.ok(ev[1]!.seq > ev[0]!.seq);
    // The session is still on the list, whatever its clock says.
    const mine = await call<{ sessions: { sid: string }[] }>(f.url, "/api/sessions/mine");
    assert.ok(mine.sessions.some((x) => x.sid === s.sid));
    await f.close();
    Date.now = realNow;
    f = await start(home);
    try {
      assert.deepEqual(await said(f.url, s), ["Before the clock moved", "After the clock moved back", "Later still"]);
    } finally {
      await f.close();
    }
  });

  // BUG (chaos 2026-12-14): takeLock (src/local/start.ts:113) believes a running Friday's lock only while
  // |held.boot − bootedAt()| < 120 s, and bootedAt() is Date.now() − os.uptime(). The wall clock moving more than two minutes after
  // the lock was written (NTP after a sleep, a person setting the time, a VM resumed) makes bootedAt() move with it where uptime
  // doesn't (Linux, Windows), so the live Friday's lock reads as one from before a restart and is taken over: two Fridays writing
  // one data folder, the thing the lock exists to stop. Expected: a lock whose pid is alive and whose process is a Friday is held
  // whatever the clock says (compare the boot only when the pid is dead or not ours, or keep a monotonic boot id).
  test("a second start whose wall clock moved 5 minutes since the first Friday took the lock still finds the folder taken", { todo: "BUG: takeLock treats a live Friday's lock as stale when the wall clock moved > 120 s (src/local/start.ts:113 bootedAt uses Date.now)" }, async (t) => {
    const home = freshHome();
    mkdirSync(home, { recursive: true });
    // Another process, alive the whole test: the first Friday as far as the lock can tell.
    const holder = spawn(process.execPath, ["-e", "setInterval(() => {}, 60000)"], { stdio: "ignore" });
    children.push(holder);
    t.after(() => void holder.kill("SIGKILL"));
    const { uptime } = await import("node:os");
    writeFileSync(path.join(home, "friday.lock"), JSON.stringify({ pid: holder.pid, boot: Math.round(Date.now() / 1000 - uptime()), at: Date.now() }));
    const realNow = Date.now;
    Date.now = () => realNow() + 5 * 60_000;
    try {
      await assert.rejects(takeLock(home), (e: unknown) => e instanceof FridayAlreadyOpen && e.pid === holder.pid);
    } finally {
      Date.now = realNow;
    }
  });

  // ── 200 threads and a 20,000-event session ───────────────────────────────────────────────────────────────────────────────────

  test("200 threads, one of 20,000 events, five cut off mid-run by a Friday that died: it starts, lists the hundred newest, says the cut ones aren't running, and stays within memory", { timeout: 300_000 }, async () => {
    const { synthHome } = await import("./synth-home.js");
    const home = freshHome();
    const made = synthHome(home, { sessions: 200, mb: 30, bigEvents: 20_000, bigMb: 10, live: 5 });
    assert.equal(made.sessions, 200);
    const heap0 = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    const f = await start(home);
    const readyMs = performance.now() - t0;
    try {
      await Promise.race([f.restored, new Promise((_, rej) => setTimeout(() => rej(new Error("what was going wasn't brought back in 120 s")), 120_000))]);
      // Generous: this machine runs other suites at once. The point is seconds, not minutes.
      assert.ok(readyMs < 30_000, `ready in ${Math.round(readyMs)} ms`);
      const t1 = performance.now();
      const mine = await call<{ sessions: { sid: string; invite: string; title?: string }[] }>(f.url, "/api/sessions/mine");
      const listMs = performance.now() - t1;
      // The list holds the 100 newest (store.ts mine(limit = 100)); the rest are the todo below.
      assert.equal(mine.sessions.length, 100, "the hundred newest threads are on the list");
      assert.ok(listMs < 10_000, `the list in ${Math.round(listMs)} ms`);

      // The long one: its newest page and its oldest both read, in order, without reading it all into the page.
      const big = mine.sessions.find((x) => x.title === "The long one");
      assert.ok(big, "the 20,000-event session is listed");
      const s = { sid: big.sid, invite: big.invite };
      const page = await history(f.url, s, 200);
      assert.equal(page.length, 200);
      for (let i = 1; i < page.length; i++) assert.ok(page[i]!.seq > page[i - 1]!.seq, "in order");
      assert.ok(page.at(-1)!.seq >= 19_000, `the newest page ends near the end: ${page.at(-1)!.seq}`);

      // The five a dead Friday left mid-run: none says a tool is attached and working (a restart said them offline or ended).
      const states = await Promise.all(
        mine.sessions.slice(0, 200).map(async (x) => {
          const evs = await history(f.url, { sid: x.sid, invite: x.invite }, 50);
          const last = (t: string) => evs.filter((e) => e.body.type === t).at(-1)?.seq ?? 0;
          return { sid: x.sid, attached: last("engine.attached"), offline: Math.max(last("engine.detached"), last("engine.offline"), last("run.ended")), started: last("run.started") };
        }),
      );
      const stuck = states.filter((x) => x.started && x.started > x.offline && x.attached > x.offline);
      assert.deepEqual(stuck.map((x) => x.sid), [], "no thread still shows a run going on a tool from a Friday that is gone");

      // Memory: the logs stay on disk; what this Friday holds is a small part of the 30 MB of history.
      const grew = (process.memoryUsage().heapUsed - heap0) / 1048576;
      assert.ok(grew < 250, `heap grew ${Math.round(grew)} MB for 200 threads and a 20,000-event session`);
    } finally {
      await f.close();
    }
  });
  // BUG (chaos 2026-12-14): GET /api/sessions/mine (src/app.ts:13189) lists store.mine(me.id), which stops at the 100 newest
  // (src/session/store.ts:758 limit = 100) and says nothing of the rest: no cursor, no count, and the page (App.tsx:429) asks for
  // no more. With 200 threads the older 100 are on no list, though their logs are all there. Expected: every thread reachable
  // (a `before`/cursor page, or a total and a "more" the sidebar can ask for).
  test("200 threads: every one can be reached from the thread list, not only the 100 newest", { todo: "BUG: /api/sessions/mine stops at 100 with no way to page (src/session/store.ts:758, src/app.ts:13189)" , timeout: 120_000 }, async () => {
    const { synthHome } = await import("./synth-home.js");
    const home = freshHome();
    synthHome(home, { sessions: 200, mb: 4, bigEvents: 500, bigMb: 1 });
    const f = await start(home);
    try {
      const mine = await call<{ sessions: { sid: string }[]; more?: unknown; total?: number; next?: unknown }>(f.url, "/api/sessions/mine");
      const reachable = mine.sessions.length === 200 || mine.more !== undefined || mine.next !== undefined || mine.total === 200;
      assert.ok(reachable, `listed ${mine.sessions.length} of 200, with no way to ask for the rest`);
    } finally {
      await f.close();
    }
  });
}
