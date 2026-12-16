// Arun, 2026-12-15: "more management with the parent threads like closing threads, etc". The parent's agent stops a thread's turn
// and closes a thread, but only once its work is in the parent's branch, so closing never loses work.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/app.js";
import { localKV } from "../src/local/kv.js";
import { NO_MODELS } from "../src/local/no-models.js";
import { MAIN_LANE } from "../src/types.js";

process.env.FRIDAY_MINE = "1";
process.env.FRIDAY_TEAMMATES_DRY = "1";

const g = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

test("the parent's agent closes a linked thread only once its work is in, and says why not before", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-manage-threads-"));
  const kv = await localKV(home);
  const app = await createApp({ port: 0, redisUrl: "", prefix: "friday:", secret: "s", driverGraceMs: 15_000, llm: NO_MODELS, dataDir: path.join(home, "uploads"), local: { redis: kv.redis, sub: kv.sub, user: { id: "local", name: "Me" } }, teammatesHome: home });
  t.after(async () => (await app.close(), await kv.close(), await rm(home, { recursive: true, force: true })));
  const post = <T>(url: string, body: unknown) => fetch(`${app.url}${url}`, { method: "POST", headers: { "Content-Type": "application/json", "x-friday-local": "1" }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<T>);
  const friday = { id: "friday", name: "Friday", kind: "system" } as const;

  const main = path.join(home, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", main]);
  await writeFile(path.join(main, "a.js"), "export const a = 1;\n");
  g(main, "add", "-A");
  g(main, "commit", "-qm", "base");
  const copy = path.join(home, "copy");
  g(main, "worktree", "add", "-q", "-b", "friday/audit", copy);

  const parent = (await post<{ sessionId: string }>("/api/sessions", { title: "Ship it" })).sessionId;
  const kid = (await post<{ sessionId: string }>("/api/sessions", { title: "Audit the menus" })).sessionId;
  const attach = (sid: string, cwd: string) => app.store.append(sid, friday, { type: "engine.attached", engine: { tool: "claude", cwd, hostId: "local" } } as never);
  await attach(parent, main);
  await attach(kid, copy);
  await app.store.append(kid, friday, { type: "session.updated", options: { parent } });
  await app.store.append(parent, friday, { type: "thread.started", sid: kid, title: "Audit the menus", tool: "claude", invite: "x", fromName: "Claude Code" });
  const call = (args: Record<string, unknown>) => app.mesh.call(parent, MAIN_LANE, "manage_threads", args);

  assert.match((await call({ action: "list" })).output, /"Audit the menus" \[id [\w-]+\] · done · on friday\/audit .*· linked to this thread/);
  assert.match((await call({ action: "stop", thread: "Audit the menus" })).output, /isn't running a turn/);

  // Work that isn't in the parent's branch: refused, with what.
  await writeFile(path.join(copy, "menu.js"), "export const menu = 1;\n");
  g(copy, "add", "-A");
  g(copy, "commit", "-qm", "menu");
  const refused = await call({ action: "close", thread: "Audit the menus" });
  assert.ok(refused.isError);
  assert.match(refused.output, /has work that isn't in your branch yet \(1 file not in yours: menu\.js\)\. Bring it together first/);
  assert.ok((await app.store.state(kid)).title, "still there");

  // Brought in (squashed, as Bring together commits): closed, unlinked from the group, and said where it happened. Its last turn
  // stopped on an error, which isn't working: closed like a finished one, and there's no turn to stop.
  g(main, "merge", "-q", "--squash", "friday/audit");
  g(main, "commit", "-qm", "Bring together");
  await app.store.append(kid, friday, { type: "run.ended", outcome: "error", error: "the tool exited" } as never);
  assert.equal((await app.store.state(kid)).run.status, "error");
  assert.match((await call({ action: "stop", thread: kid })).output, /isn't running a turn/);
  const closed = await call({ action: "close", thread: kid });
  assert.ok(!closed.isError, closed.output);
  assert.match(closed.output, /Closed "Audit the menus": its work is in your branch, and its branch friday\/audit stays/);
  const evs = await app.store.events(parent);
  assert.ok(evs.some((e) => e.body.type === "thread.unlinked" && e.body.sid === kid), "off the group's strip");
  assert.ok(evs.some((e) => e.body.type === "thread.managed" && e.body.action === "closed" && e.body.sid === kid));
  assert.ok(g(main, "branch", "--list", "friday/audit").includes("friday/audit"), "its branch stays");
  assert.doesNotMatch((await call({ action: "list" })).output, /Audit the menus/);
});

// Arun, 2026-12-15: closed threads stayed in the sidebar as blank rows that opened "history is gone". A session the server deletes
// tells this computer's page at once ("sessions" on its stream), and the page's next look finds it gone.
test("a deleted session tells this computer's page, which then finds it gone", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-gone-ping-"));
  const kv = await localKV(home);
  const app = await createApp({ port: 0, redisUrl: "", prefix: "friday:", secret: "s", driverGraceMs: 15_000, llm: NO_MODELS, dataDir: path.join(home, "uploads"), local: { redis: kv.redis, sub: kv.sub, user: { id: "local", name: "Me" }, backdrops: path.join(home, "backdrops") }, teammatesHome: home });
  const ac = new AbortController();
  t.after(async () => (ac.abort(), await app.close(), await kv.close(), await rm(home, { recursive: true, force: true })));
  // As the paired phone asks (it carries no Origin): a page's Origin would have to be the app's own address, which this app has none of.
  const headers = { "Content-Type": "application/json", "x-friday-local": "1", "x-friday-via": "phone" };
  const post = <T>(url: string, body: unknown) => fetch(`${app.url}${url}`, { method: "POST", headers, body: JSON.stringify(body) }).then((r) => r.json() as Promise<T>);
  const sid = (await post<{ sessionId: string }>("/api/sessions", { title: "Audit the menus" })).sessionId;
  // What its making told the page has gone by (told at most every 2 seconds) before the page listens.
  await new Promise((r) => setTimeout(r, 2_300));
  const res = await fetch(`${app.url}/api/local/backdrops/events`, { headers: { "x-friday-local": "1" }, signal: ac.signal });
  const reader = res.body!.getReader();
  let text = "";
  const until = async (re: RegExp, ms: number) => {
    const end = Date.now() + ms;
    while (!re.test(text)) {
      if (Date.now() > end) return false;
      const got = await Promise.race([reader.read(), new Promise<null>((r) => setTimeout(() => r(null), Math.max(1, end - Date.now())))]);
      if (got?.value) text += new TextDecoder().decode(got.value);
    }
    return true;
  };
  assert.ok(await until(/data: /, 3_000), `the stream opened: ${res.status}`);
  text = "";
  assert.deepEqual(await post("/api/sessions/" + sid + "/delete", {}), { ok: true, deleted: true });
  assert.ok(await until(/event: changed\ndata: sessions\n\n/, 4_000), `told: ${JSON.stringify(text)}`);
  const seen = await post<{ gone?: string[] }>("/api/attention", { sids: [sid] });
  assert.deepEqual(seen.gone, [sid]);
});
