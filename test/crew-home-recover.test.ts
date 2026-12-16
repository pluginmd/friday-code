import assert from "node:assert/strict";
import test from "node:test";
import RedisMock from "ioredis-mock";
import type { Redis } from "ioredis";
import { CrewHomeKeeper } from "../src/crew-home.js";
import { packSnapshot, MOVE_KIND, MOVE_VERSION } from "../src/crew-move.js";
import { TeammateStore } from "../src/teammates.js";

const P = "friday:";
let n = 0;
const HOST = { id: "h1", label: "mini", ssh: "mini" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });

function keeper(hostCall: (route: string) => Response | Promise<Response>) {
  const redis = new (RedisMock as unknown as new (o: object) => Redis)({ port: 32_000 + ++n });
  const store = new TeammateStore(redis, P);
  const paused: boolean[] = [];
  const k = new CrewHomeKeeper({
    redis, prefix: P, dataDir: "/tmp/x-data", userHome: "/tmp/x-home", platform: "darwin", machine: () => "laptop", teammates: store,
    pause: async (on) => void paused.push(on), stopAll: async () => {}, reap: async () => {}, crewNow: async () => ({ mates: 0, working: 0, needs: 0, nextAt: null, active: false, paused: false }),
    toolsHere: async () => [], signIn: () => undefined, exists: async () => true,
    hosts: { list: async () => [{ id: "h1", label: "mini", ssh: "mini", port: 1, url: "", link: "up", addedAt: 1 } as never], call: async (_i, route) => hostCall(route), kick() {} },
  });
  return { redis, store, k, paused };
}
const settle = () => new Promise((r) => setTimeout(r, 60));
const moving = (wasPaused = false) => JSON.stringify({ where: "moving", host: HOST, id: "m1", wasPaused, since: 1 });

test("a restart in the middle of a move: the host has the crew, so it is running there (C-001)", async () => {
  const { redis, k } = keeper((r) => (r.endsWith("/move/state") ? json({ where: "here", id: "m1", from: "laptop" }) : json({}, 404)));
  await redis.set(`${P}crew:home`, moving());
  await k.home();
  await settle();
  assert.equal((await k.home()).where, "host");
  assert.equal(await k.runsHere(), false);
});

test("a restart in the middle of a move: the host never took it, so it stays here and is let go on (C-001)", async () => {
  const { redis, k, paused } = keeper((r) => (r.endsWith("/move/state") ? json({ where: "here" }) : json({}, 404)));
  await redis.set(`${P}crew:home`, moving(false));
  await k.home();
  await settle();
  assert.equal((await k.home()).where, "here");
  assert.equal(await k.runsHere(), true);
  assert.deepEqual(paused, [false]);
});

test("a host that cannot be asked, or is still taking the crew in, leaves it held and asks again on the tick (C-001, C-008)", async () => {
  let mode: "down" | "busy" | "ok" = "down";
  const { redis, k } = keeper((r) => {
    if (mode === "down") throw new Error("ssh down");
    return json(mode === "busy" ? { where: "gone", busy: true } : { where: "here", id: "m1" });
  });
  await redis.set(`${P}crew:home`, moving());
  await k.home();
  await settle();
  assert.equal((await k.home()).where, "moving");
  mode = "busy";
  await k.tick();
  assert.equal((await k.home()).where, "moving");
  mode = "ok";
  await k.tick();
  assert.equal((await k.home()).where, "host");
});

const snapWithBadKeys = () =>
  packSnapshot({
    friday: MOVE_KIND, version: MOVE_VERSION, id: "m1", from: { name: "mini", platform: "linux", home: "/h" }, made: 1,
    keys: [{ k: `${P}teammates:team`, t: "string", v: "s1" }, { k: `${P}teammates`, t: "list", v: "not-an-array" }], files: [], skipped: [],
    summary: { mates: [], rooms: 0, routines: 0, goals: 0, roomFolders: [] },
  } as never);

test("a failed take-in on the way back is recorded and can be tried again (C-002)", async () => {
  const { redis, k } = keeper((r) => (r.endsWith("/move/out") ? new Response(new Uint8Array(snapWithBadKeys()), { status: 200 }) : json({}, 404)));
  await redis.hset(`${P}teammates`, "t1", JSON.stringify({ id: "t1", name: "Nova" }));
  await redis.set(`${P}crew:home`, JSON.stringify({ where: "host", host: HOST, id: "m1", wasPaused: false, since: 1 }));
  await k.home();
  const job = k.back() as { done: boolean; error?: string };
  for (let i = 0; i < 100 && !job.done; i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(job.error, "the failure is said");
  assert.equal((await k.home()).where, "host", "back-failed puts it on the host again");
  assert.ok(!("error" in (k.back() as object)), "and a retry is allowed");
});

test("a lost answer with a failed state check never rolls the crew back here (C-008)", async () => {
  const { redis, store, k, paused } = keeper((r) => {
    if (r.endsWith("/move/check")) return json({ name: "mini", platform: "linux", home: "/h", tools: [{ tool: "claude", name: "Claude Code", installed: true, loggedIn: true }], exists: {}, crew: { mates: 0, where: "here" } });
    throw new Error("connection lost");
  });
  await redis.hset(`${P}teammates`, "t1", JSON.stringify({ id: "t1", name: "Nova", tool: "claude", folder: "" }));
  const job = k.move("h1", {}) as { done: boolean; error?: string };
  for (let i = 0; i < 100 && !job.done; i++) await new Promise((r) => setTimeout(r, 20));
  const w = (await k.home()).where;
  assert.notEqual(w, "here", "the crew must not be put back here while the host may run it");
  assert.equal(w, "moving");
  assert.ok(!paused.includes(false), "and not let go on here");
});
