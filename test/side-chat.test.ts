import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { SIDE_LIMIT, sideAllowed, sideChatRoutes, type SideChatDeps } from "../src/routes/side-chat.js";

/** The side chat's route (routes/side-chat.ts): members only, the coding tool's small model, lean, nothing written to the session. */
const body = { text: "const t = a + b;", source: { kind: "file", path: "a.ts", from: 1, to: 1 }, question: "why add?" };

async function serve(over: Partial<SideChatDeps> = {}, calls: { params: unknown[] } = { params: [] }) {
  const deps: SideChatDeps = {
    memberOnly: async (req, res, sid) => {
      if (req.headers["x-member"] === "none") return void res.writeHead(403).end(JSON.stringify({ error: "no" })), null;
      return { id: sid === "viewer" ? "v" : "u1", name: "Ann" };
    },
    state: async (sid) => ({ members: { v: { role: "viewer" }, u1: { role: "owner" } }, engines: sid === "toolless" ? {} : { main: { tool: "claude" }, other: { tool: "codex" } } }),
    ask: async (_me, params) => (calls.params.push(params), { text: " Because it sums. " }),
    ...over,
  };
  const server = http.createServer((req, res) => void sideChatRoutes(deps, req, res, new URL(req.url ?? "/", "http://x")).then((did) => did || res.writeHead(404).end("{}")));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (path: string, b: unknown, headers: Record<string, string> = {}) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(b) });
  return { post, base, close: () => server.close() };
}

test("a question is answered on the tool's small model, lean, and the answer is trimmed", async () => {
  const calls = { params: [] as unknown[] };
  const s = await serve({}, calls);
  const r = await s.post("/api/sessions/s1/side-chat", body);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { text: "Because it sums." });
  const p = calls.params[0] as { tool: string; model: string; lean: boolean; prompt: string; system: string };
  assert.deepEqual([p.tool, p.model, p.lean], ["claude", "haiku", true]);
  assert.match(p.prompt, /Picked from a\.ts:1/);
  assert.match(p.prompt, /Question: why add\?$/);
  s.close();
});

test("another lane's tool is asked when the page names the lane", async () => {
  const calls = { params: [] as unknown[] };
  const s = await serve({}, calls);
  await s.post("/api/sessions/s1/side-chat", { ...body, lane: "other" });
  assert.deepEqual([(calls.params[0] as { tool: string }).tool, (calls.params[0] as { model: string }).model], ["codex", "gpt-6-luna"]);
  s.close();
});

test("refusals: not a member, a viewer, no tool, a bad body", async () => {
  const s = await serve();
  assert.equal((await s.post("/api/sessions/s1/side-chat", body, { "x-member": "none" })).status, 403);
  assert.equal((await s.post("/api/sessions/viewer/side-chat", body)).status, 403);
  const none = await s.post("/api/sessions/toolless/side-chat", body);
  assert.equal(none.status, 409);
  assert.match(((await none.json()) as { error: string }).error, /no coding tool/);
  const bad = await s.post("/api/sessions/s1/side-chat", { ...body, question: "" });
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as { error: string }).error, "Ask something.");
  s.close();
});

test("a small model the tool turns down is retried on its own default; other failures are said plainly", async () => {
  const seen: (string | undefined)[] = [];
  const s = await serve({
    ask: async (_me, p) => {
      seen.push(p.model);
      if (p.model) throw new Error("model not found");
      return { text: "ok" };
    },
  });
  assert.equal((await s.post("/api/sessions/s1/side-chat", body)).status, 200);
  assert.deepEqual(seen, ["haiku", undefined]);
  s.close();
  const t = await serve({ ask: async () => { throw new Error("socket hang up"); } });
  const r = await t.post("/api/sessions/s1/side-chat", body);
  assert.equal(r.status, 502);
  assert.match(((await r.json()) as { error: string }).error, /couldn't be answered/);
  t.close();
  const e = await serve({ ask: async () => ({ text: "  " }) });
  assert.equal((await e.post("/api/sessions/s1/side-chat", body)).status, 502);
  e.close();
});

test("only POST to its own path is its business", async () => {
  const s = await serve();
  assert.equal((await fetch(s.base + "/api/sessions/s1/side-chat")).status, 404);
  assert.equal((await s.post("/api/sessions/s1/other", body)).status, 404);
  s.close();
});

test("a person is held to a few questions in a window", () => {
  const t0 = 1_000_000;
  for (let i = 0; i < SIDE_LIMIT; i++) assert.equal(sideAllowed("k", t0 + i), true);
  assert.equal(sideAllowed("k", t0 + 100), false);
  assert.equal(sideAllowed("k", t0 + 11 * 60_000), true);
  assert.equal(sideAllowed("other", t0), true);
});
