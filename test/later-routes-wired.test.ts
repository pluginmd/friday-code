import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { KEY_HEADER } from "../src/local/local-key.js";
import { startLocal } from "../src/local/start.js";

/** Run later and Today live in routes/later.ts since the app.ts split (audit 2026-12-13, P2-1): each still answered by its own code. */
test("Run later and Today are answered by their own handlers after the move out of app.ts", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-later-wired-"));
  const friday = await startLocal({ home, port: 0 });
  t.after(async () => {
    await friday.close();
    await rm(home, { recursive: true, force: true });
  });
  const call = async (method: string, route: string, body?: unknown) => {
    const r = await fetch(`${friday.url}${route}`, { method, headers: { [KEY_HEADER]: friday.key, origin: friday.url, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json().catch(() => null)) as Record<string, unknown> | null };
  };
  const missing = await call("GET", "/api/later-nothing");
  const list = await call("GET", "/api/later");
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body?.tasks), JSON.stringify(list.body));
  const bad = await call("POST", "/api/later", {});
  assert.equal(bad.status, 400, "a task with nothing in it is refused by the route, not missed");
  const today = await call("GET", "/api/today");
  assert.equal(today.status, 200, JSON.stringify(today.body));
  const none = await call("GET", "/api/later/0123456789");
  assert.notDeepEqual(none, missing, "one task by id is the route's, even when there's no such task");
});
