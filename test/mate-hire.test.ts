// A crew mate hired in one sentence (TeammateForm.tsx, app.ts addTeammate): its job is its instructions, the apps sent with it
// are what it gets, and the sentence is the person's first message in its chat.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/app.js";
import { localKV } from "../src/local/kv.js";
import { NO_MODELS } from "../src/local/no-models.js";
import type { TeammateView } from "../src/teammates.js";

process.env.FRIDAY_TEAMMATES_DRY = "1";
process.env.FRIDAY_EDITION = "local";

test("hired from one sentence: the job is its first message, with the apps it was given", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-hire-"));
  const kv = await localKV(home);
  const app = await createApp({ port: 0, redisUrl: "", prefix: "friday:", secret: "s", driverGraceMs: 15_000, llm: NO_MODELS, dataDir: path.join(home, "uploads"), local: { redis: kv.redis, sub: kv.sub, user: { id: "local", name: "Me" } }, teammatesHome: home });
  t.after(async () => (await app.close(), await kv.close(), await rm(home, { recursive: true, force: true })));
  const headers = { "Content-Type": "application/json", "x-friday-local": "1" };
  const job = "Every morning, sum up new GitHub issues for me";
  const r = await fetch(`${app.url}/api/teammates`, { method: "POST", headers, body: JSON.stringify({ name: "Pip", role: job, tool: "claude", folder: path.join(home, "Pip"), first: job, apps: { gh1: { level: "read", at: 1 } } }) });
  assert.equal(r.status, 200);
  const team = (await r.json()) as { sid: string; teammates: TeammateView[] };
  const pip = team.teammates[0]!;
  assert.equal(pip.role, job);
  assert.deepEqual(pip.apps, { gh1: { level: "read", at: 1 } });
  const said = (await app.store.events(team.sid)).filter((e) => (e.lane ?? "") === pip.lane && e.body.type === "instruction" && e.actor.kind === "human");
  assert.equal(said.length, 1);
  assert.equal((said[0]!.body as { text: string }).text, job);
  // One made without a sentence (Starter crew, a mate's own manage_teammate) gets no first message.
  const r2 = await fetch(`${app.url}/api/teammates`, { method: "POST", headers, body: JSON.stringify({ name: "Kit", tool: "claude", folder: path.join(home, "Kit") }) });
  const kit = ((await r2.json()) as { teammates: TeammateView[] }).teammates.find((m) => m.name === "Kit")!;
  assert.equal((await app.store.events(team.sid)).filter((e) => (e.lane ?? "") === kit.lane && e.body.type === "instruction").length, 0);
});
