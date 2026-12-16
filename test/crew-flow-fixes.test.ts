import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { createApp } from "../src/app.js";
import { localKV } from "../src/local/kv.js";
import { NO_MODELS } from "../src/local/no-models.js";
import { MAIN_LANE } from "../src/types.js";
import { retryDue, runVerdict, wakeCapLifts, MAX_WAKES_PER_DAY } from "../src/teammate-checkins.js";
import { mergeHeld, type Held } from "../src/plan-scheduler.js";

process.env.FRIDAY_MINE = "1";
process.env.FRIDAY_TEAMMATES_DRY = "1";
process.env.FRIDAY_NO_TELEMETRY = "1";

async function rig(t: TestContext, names = ["Ivy"]) {
  const home = await mkdtemp(path.join(tmpdir(), "friday-probe-"));
  const kv = await localKV(home);
  const app = await createApp({ port: 0, redisUrl: "", prefix: "friday:", secret: "s", driverGraceMs: 15_000, llm: NO_MODELS, dataDir: path.join(home, "uploads"), local: { redis: kv.redis, sub: kv.sub, user: { id: "local", name: "Me" } }, teammatesHome: home });
  t.after(async () => (await app.close(), await kv.close(), await rm(home, { recursive: true, force: true })));
  const local = { "Content-Type": "application/json", "x-friday-local": "1" };
  const api = (url: string, method = "GET", body?: unknown) => fetch(`${app.url}${url}`, { method, headers: local, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));
  let team: any;
  for (const n of names) team = (await api("/api/teammates", "POST", { name: n, tool: "claude", folder: path.join(home, n) })).json;
  const mates = Object.fromEntries(team.teammates.map((m: any) => [m.name, m])) as Record<string, { id: string; lane: string }>;
  for (const m of Object.values(mates)) await app.store.append(team.sid, { id: "local", name: "Me", kind: "human" }, { type: "engine.attached", engine: { tool: "claude", cwd: home, hostId: "local", hostName: "Me", mode: "full" } }, { lane: m.lane });
  const asMate = (n: string, name: string, args: Record<string, unknown>) => app.mesh.call(team.sid, mates[n]!.lane, name, args);
  const hooks = (app as any).teammates as { wakes(now?: number): Promise<void>; checkIns(now: Date): Promise<void> };
  return { app, kv, home, api, sid: team.sid as string, mates, asMate, hooks };
}
const old = (f: string) => utimes(f, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));


test("a run the person stopped, asked them something or handed over is not retried; an error is (N-013)", () => {
  const run = (v: ReturnType<typeof runVerdict>) => ({ runs: [{ id: "a", start: 0, end: 1000, ...v }] }) as never;
  const later = 1000 + 11 * 60_000;
  assert.equal(retryDue(run(runVerdict({ outcome: "stopped", said: "" })), later), null);
  assert.equal(retryDue(run(runVerdict({ outcome: "waiting", said: "?" })), later), null);
  assert.equal(retryDue(run(runVerdict({ outcome: "done", said: "", handOver: "Sign in to x" })), later), null);
  assert.equal(retryDue(run(runVerdict({ outcome: "error", said: "", error: "API Error: 500" })), later)?.id, "a");
});

test("a wake's cap lifts a day after the run that brings it under (C-010)", () => {
  const now = 10 * 86_400_000;
  const runs = Array.from({ length: MAX_WAKES_PER_DAY }, (_, i) => ({ id: `r${i}`, start: now - 3_600_000 * (9 - i), state: "succeeded" as const }));
  assert.equal(wakeCapLifts({ runs }, now), runs[0]!.start + 86_400_000 + 60_000);
  assert.equal(wakeCapLifts({ runs: runs.slice(1) }, now), now);
});

test("two news items for one held wake are kept together (C-011)", () => {
  const h = (ask: string, until: number): Held => ({ kind: "wake", id: "w", mate: "m", name: "Ivy", tool: "claude", title: "t", urgent: false, until, line: "", ask, at: until });
  const m = mergeHeld(h("[Wake] first.txt", 5), h("[Wake] second.txt", 9));
  assert.match(m.ask, /first\.txt[\s\S]*second\.txt/);
  assert.equal(m.until, 9);
  assert.equal(mergeHeld(h("[Wake] same", 5), h("[Wake] same", 6)).ask, "[Wake] same");
});

test("two news items for one held wake are both delivered when it runs (C-011, app)", async (t) => {
  process.env.FRIDAY_TEST_WINDOWS = JSON.stringify({ claude: [{ kind: "five_hour", usedPercent: 90, resetsAt: -3600 }] });
  t.after(() => delete process.env.FRIDAY_TEST_WINDOWS);
  const r = await rig(t);
  const drop = path.join(r.home, "drop");
  await mkdir(drop);
  const made = await r.asMate("Ivy", "manage_routine", { action: "create", asked: true, name: "Inbox", does: "Look", on: { kind: "folder", path: drop } });
  assert.ok(!made.isError, made.output);
  let now = Date.now();
  await r.hooks.wakes(now);
  for (const n of ["first.txt", "second.txt"]) { const f = path.join(drop, n); await writeFile(f, "x"); await old(f); now += 20_000; await r.hooks.wakes(now); }
  const rows = Object.values(await r.kv.redis.hgetall("friday:crew-held")).map((v) => JSON.parse(v));
  assert.equal(rows.length, 1);
  assert.match(rows[0].ask, /first\.txt/);
  assert.match(rows[0].ask, /second\.txt/);
});

test("a wake over its daily cap is held for when the cap lifts, not dropped (C-010, app)", async (t) => {
  const r = await rig(t);
  const drop = path.join(r.home, "drop");
  await mkdir(drop);
  const made = await r.asMate("Ivy", "manage_routine", { action: "create", asked: true, name: "Inbox", does: "Look at it", on: { kind: "folder", path: drop } });
  assert.ok(!made.isError, made.output);
  const asks = async () => (await r.app.store.events(r.sid)).filter((e) => (e.lane ?? MAIN_LANE) === r.mates.Ivy!.lane && e.body.type === "instruction" && e.body.text.startsWith("[Wake] "));
  let now = Date.now();
  await r.hooks.wakes(now);
  for (let i = 1; i <= 9; i++) {
    const f = path.join(drop, `file-${i}.txt`);
    await writeFile(f, "x"); await old(f);
    now += 20_000;
    await r.hooks.wakes(now);
  }
  const held = Object.values(await r.kv.redis.hgetall("friday:crew-held")).map((v) => JSON.parse(v));
  assert.equal(held.length, 1, "the ninth file's news is kept");
  assert.match(held[0].ask, /file-9/);
  assert.ok(held[0].until > now, "until the cap lifts");
  assert.ok((await asks()).length >= 1);
});

test("a thread routine that cannot open a thread records a failed run and says why (C-006)", async (t) => {
  const r = await rig(t);
  const ivy = r.mates.Ivy!;
  const made = await r.asMate("Ivy", "manage_routine", { action: "create", asked: true, name: "Hourly", does: "Check things", every: "hourly", where: "thread" });
  assert.ok(!made.isError, made.output);
  for (let i = 0; i < 40; i++) { const x = await r.api("/api/teammates/rooms", "POST", { thread: ivy.id }); assert.equal(x.status, 200, JSON.stringify(x.json)); }
  await r.hooks.checkIns(new Date(Date.UTC(2031, 0, 6, 10, 5)));
  const row = ((await r.api("/api/teammates")).json.teammates.find((x: any) => x.id === ivy.id).checkins ?? [])[0];
  assert.equal(row.runs?.length, 1, "a run is recorded");
  assert.equal(row.runs[0].state, "failed");
  assert.match(row.runs[0].reason, /threads/);
});

test("a routine due while Friday was closed is caught up at the next start and says so (J-004, C-019)", async (t) => {
  const r = await rig(t);
  const made = await r.asMate("Ivy", "manage_routine", { action: "create", asked: true, name: "Morning", does: "Look at the board", every: "daily", at: "09:00", tz: "America/New_York" });
  assert.ok(!made.isError, made.output);
  // Friday last looked at 07:00 and was closed until 13:00: nothing in memory, only what it kept. On this computer's clock, which a
  // routine runs on (a CI runner on UTC missed the 09:00 that New York times put before it, 2026-12-16).
  await r.kv.redis.set("friday:crew:looked", String(new Date(2031, 0, 6, 7, 0).getTime()));
  await r.hooks.checkIns(new Date(2031, 0, 6, 13, 0));
  const asks = (await r.app.store.events(r.sid)).filter((e) => e.body.type === "instruction" && e.body.text.startsWith("[Check-in]"));
  assert.equal(asks.length, 1, "the 09:00 run is caught up");
  assert.match((asks[0]!.body as { text: string }).text, /missed|while|closed|asleep/i);
});
