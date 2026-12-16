import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/app.js";
import { localKV } from "../src/local/kv.js";
import { NO_MODELS } from "../src/local/no-models.js";
process.env.FRIDAY_MINE = "1"; process.env.FRIDAY_TEAMMATES_DRY = "1"; process.env.FRIDAY_NO_TELEMETRY = "1";
const mk = async (home: string) => {
  const kv = await localKV(home);
  const app = await createApp({ port: 0, redisUrl: "", prefix: "friday:", secret: "s", driverGraceMs: 15_000, llm: NO_MODELS, dataDir: path.join(home, "uploads"), local: { redis: kv.redis, sub: kv.sub, user: { id: "local", name: "Me" } }, teammatesHome: home });
  const local = { "Content-Type": "application/json", "x-friday-local": "1" };
  const api = (url: string, method = "GET", body?: unknown) => fetch(`${app.url}${url}`, { method, headers: local, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));
  return { kv, app, api };
};
test("a deleted mate's name given to a new mate gets a folder of its own, not the old MEMORY.md (C-012)", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-probe-"));
  const a = await mk(home);
  t.after(async () => (await a.app.close(), await a.kv.close(), await rm(home, { recursive: true, force: true })));
  const t1 = (await a.api("/api/teammates", "POST", { name: "Nova", tool: "claude" })).json.teammates[0];
  await writeFile(path.join(t1.folder, "MEMORY.md"), "## About you\n- hates mondays\n");
  await a.api(`/api/teammates/${t1.id}`, "DELETE");
  const t2 = (await a.api("/api/teammates", "POST", { name: "Nova", tool: "claude" })).json.teammates[0];
  const mem = (await a.api(`/api/teammates/${t2.id}/memory`)).json;
  assert.notEqual(t1.folder, t2.folder);
  assert.notEqual(mem.text, "## About you\n- hates mondays\n");
});
