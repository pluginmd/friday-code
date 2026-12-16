import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { KEY_HEADER } from "../src/local/local-key.js";
import { startLocal } from "../src/local/start.js";

/** Repo memory lives in routes/brain.ts since the app.ts split (audit 2026-12-13, P2-1): each route still answered by its own code. */
test("repo memory routes are answered by their own handlers after the move out of app.ts", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-brain-wired-"));
  const friday = await startLocal({ home, port: 0 });
  t.after(async () => {
    await friday.close();
    await rm(home, { recursive: true, force: true });
  });
  const call = async (method: string, route: string, body?: unknown) => {
    const r = await fetch(`${friday.url}${route}`, { method, headers: { [KEY_HEADER]: friday.key, origin: friday.url, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json().catch(() => null)) as Record<string, unknown> | null };
  };
  const top = await call("GET", "/api/brain");
  assert.equal(top.status, 200, JSON.stringify(top.body));
  assert.equal(typeof top.body?.enabled, "boolean");
  assert.ok(!("mayToggle" in (top.body ?? {})), "this computer's person always may; the page isn't told");
  const off = await call("POST", "/api/brain/settings", { enabled: false });
  assert.deepEqual(off.body, { enabled: false });
  assert.equal((await call("GET", "/api/brain")).body?.enabled, false);
  await call("POST", "/api/brain/settings", { enabled: true });
  assert.equal((await call("GET", "/api/brain/entries")).status, 400, "no repo named");
  const repo = encodeURIComponent("github.com/demo/app");
  const added = await call("POST", `/api/brain/entries?repo=${repo}`, { text: "Run npm test before pushing.", kind: "convention" });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const id = (added.body?.entry as { id: string }).id;
  const list = await call("GET", `/api/brain/entries?repo=${repo}`);
  assert.deepEqual((list.body?.entries as { id: string }[]).map((e) => e.id), [id]);
  const brief = await call("GET", `/api/brain/brief?repo=${repo}&task=push`);
  assert.equal(typeof brief.body?.budget, "number");
  const pinned = await call("PATCH", `/api/brain/entry?repo=${repo}&id=${id}`, { pinned: true });
  assert.equal((pinned.body?.entry as { pinned?: boolean }).pinned, true);
  assert.equal((await call("POST", `/api/brain/rule?repo=${repo}`, { text: "x", how: "nope" })).status, 400, "a rule needs a way to be checked");
  assert.deepEqual((await call("DELETE", `/api/brain/entry?repo=${repo}&id=${id}`)).body, { ok: true });
});
