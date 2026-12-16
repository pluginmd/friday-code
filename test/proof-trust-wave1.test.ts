// Spec 28 trust audit (2026-12-13), N-009 and N-011: the link check never reaches a private address or follows a redirect, and a
// message id, a booking number or a file path is checked against what the run's tools returned before it shows Sent, Booked, Saved.
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkProof, seenInResults } from "../src/proof-kinds.js";
import { fileThere, postProof, reach } from "../src/team-proof-tool.js";
import type { SessionEvent } from "../src/types.js";

test("N-009: the link check does not reach loopback, private or metadata addresses, and follows no redirect", async () => {
  const hits: string[] = [];
  const srv = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    res.writeHead(302, { location: "/internal-secret" });
    res.end();
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as { port: number }).port;
  try {
    assert.equal(await reach(`http://127.0.0.1:${port}/admin`), false);
    assert.equal(await reach("http://169.254.169.254/latest/meta-data/"), false);
    assert.equal(await reach("http://10.0.0.5/x"), false);
    assert.equal(await reach("http://[::1]/x"), false);
    assert.equal(await reach("http://[::ffff:127.0.0.1]/x"), false);
    assert.deepEqual(hits, [], "nothing reached the server");
    // A public-looking host that redirects is not followed: the one answer is the answer.
    const seen: string[] = [];
    const fake = (async (u: unknown, init?: RequestInit) => (seen.push(`${String(u)} ${init?.redirect}`), new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } }))) as typeof fetch;
    assert.equal(await reach("https://example.com/p", fake), true);
    assert.deepEqual(seen, ["https://example.com/p manual"]);
    assert.equal(await reach("https://example.com/gone", (async () => new Response(null, { status: 404 })) as typeof fetch), false);
  } finally {
    srv.close();
  }
});

test("N-009: a post whose link is on a private network is Not checked", async () => {
  const events: unknown[] = [];
  const store = { state: async () => ({ lanes: [{ id: "l1", name: "Ivy" }], options: {}, engines: {}, board: { tasks: [] }, members: {}, lastSeq: 0 }), events: async () => [], append: async (_s: string, _a: unknown, b: unknown) => void events.push(b) };
  const call = (args: Record<string, unknown>) => postProof(store as never, "s", "l1", { done: "did it", checked: "looked", unsure: "none", ...args }, (u) => ({ ok: true, url: String(u) }));
  const first = await call({ kind: "post", evidence: { url: "http://127.0.0.1:9/admin" } });
  assert.equal(first.isError, true, "nudged once");
  await call({ kind: "post", evidence: { url: "http://127.0.0.1:9/admin" } });
  assert.equal((events.at(-1) as { standing: string }).standing, "not-checked");
});

const ev = (seq: number, body: Record<string, unknown>, lane = "l") => ({ seq, ts: 0, lane, actor: { kind: "agent", id: "a", name: "A" }, body }) as unknown as SessionEvent;
const sendLog = (output: string) => [
  ev(1, { type: "run.started" }),
  ev(2, { type: "agent.message", text: "", toolCalls: [{ id: "c1", name: "mcp__gmail__send_email", arguments: "{}" }] }),
  ev(3, { type: "tool.result", callId: "c1", name: "mcp__gmail__send_email", output, isError: false }),
];

test("N-011: a message id must be one the sending app gave back", async () => {
  const log = sendLog("Sent. id: 18c4f2a9b7");
  const seen = seenInResults(log, "l", 1);
  const good = await checkProof("message", { id: "18c4f2a9b7", to: "dana@x.co" }, { seen });
  assert.deepEqual([good.ok, good.standing, good.line], [true, "sent", "Sent to dana@x.co (message 18c4f2a9b7)"]);
  // A forged id with no send behind it.
  const none = await checkProof("message", { id: "abc123def", to: "dana@x.co" }, { seen: seenInResults([ev(1, { type: "run.started" })], "l", 1), recorded: false });
  assert.deepEqual([none.ok, none.standing], [false, "not-checked"]);
  // A forged id next to a real recorded send: it is Sent, but the id is not shown as verified.
  const forged = await checkProof("message", { id: "abc123def", to: "dana@x.co" }, { seen, recorded: true });
  assert.equal(forged.line, "Sent to dana@x.co");
  // Another lane's results do not count.
  assert.equal((await checkProof("message", { id: "18c4f2a9b7", to: "d@x.co" }, { seen: seenInResults(log, "other", 1) })).ok, false);
});

test("N-011: a booking number must have come from a tool", async () => {
  const log = [ev(1, { type: "run.started" }), ev(2, { type: "tool.result", callId: "c", name: "browser", output: "Thanks! Your confirmation number is AB12CD9.", isError: false })];
  const seen = seenInResults(log, "l", 1);
  assert.equal((await checkProof("booking", { reference: "ab12cd9", when: "Fri" }, { seen })).standing, "booked");
  const forged = await checkProof("booking", { reference: "ZZ99YY8" }, { seen });
  assert.deepEqual([forged.ok, forged.standing], [false, "not-checked"]);
  // post_proof's own result is not a source.
  assert.equal(seenInResults([ev(2, { type: "tool.result", callId: "c", name: "mcp__friday__post_proof", output: "ZZ99YY8", isError: false })], "l", 0)("ZZ99YY8"), false);
});

test("N-011: a file path must be there", async () => {
  assert.equal(await fileThere("/definitely/not/here/x.pdf"), false);
  assert.equal(await fileThere("reports/week-50.pdf"), null, "a relative path can't be told from here");
  assert.equal(await fileThere(fileURLToPath(import.meta.url)), true);
  const missing = await checkProof("file", { file: "/definitely/not/here/x.pdf" }, { exists: fileThere });
  assert.deepEqual([missing.ok, missing.standing], [false, "not-checked"]);
  assert.equal((await checkProof("file", { file: fileURLToPath(import.meta.url) }, { exists: fileThere })).standing, "done");
  assert.equal((await checkProof("file", { file: "reports/week-50.pdf" }, { exists: fileThere })).standing, "done", "can't tell is accepted");
  assert.equal((await checkProof("report", { url: "https://x.com/r" }, { loads: async () => false })).ok, false);
});
