// Honest done for every kind of work (proof-kinds.ts; spec 28 behaviour 7): a sent message needs its id, a post its link, a booking
// its number; a claim with none is nudged once, then shown as Not checked.
import assert from "node:assert/strict";
import test from "node:test";
import { checkProof, cleanEvidence, markNudged, nudge, recordedSend, wasNudged, clearNudged } from "../src/proof-kinds.js";
import type { SessionEvent } from "../src/types.js";

test("sent needs a sent-message id (or a recorded send), and says to whom", async () => {
  const ok = await checkProof("message", { id: "18c4f2a9", to: "dana@yourteam.co" });
  assert.deepEqual([ok.ok, ok.standing], [true, "sent"]);
  assert.match(ok.line, /^Sent to dana@yourteam\.co \(message 18c4f2a9\)$/);
  for (const e of [{}, { to: "dana@yourteam.co" }, { id: "n/a", to: "dana" }, { id: "pending" }]) assert.deepEqual([(await checkProof("message", e)).ok, (await checkProof("message", e)).standing], [false, "not-checked"], JSON.stringify(e));
  // A send the log recorded stands in for an id some apps don't give.
  assert.equal((await checkProof("message", { to: "dana@yourteam.co" }, { recorded: true })).standing, "sent");
});

test("posted needs a link, and a link that is plainly dead is not a post", async () => {
  assert.equal((await checkProof("post", { url: "https://x.com/arun/status/1" })).standing, "posted");
  assert.equal((await checkProof("post", { url: "not a link" })).standing, "not-checked");
  assert.equal((await checkProof("post", {})).ok, false);
  const dead = await checkProof("post", { url: "https://x.com/gone" }, { loads: async () => false });
  assert.deepEqual([dead.ok, dead.standing], [false, "not-checked"]);
  assert.equal((await checkProof("post", { url: "https://x.com/maybe" }, { loads: async () => null })).standing, "posted", "can't tell is accepted");
});

test("booked needs a confirmation number; a file or a report needs what it made", async () => {
  assert.equal((await checkProof("booking", { reference: "AB12CD", when: "Fri 9 am" })).line, "Booked, confirmation AB12CD for Fri 9 am");
  assert.equal((await checkProof("booking", { reference: "tbd" })).standing, "not-checked");
  assert.equal((await checkProof("file", { file: "reports/week-50.pdf" })).standing, "done");
  assert.equal((await checkProof("file", {})).ok, false);
  assert.equal((await checkProof("report", { url: "https://notion.so/report-1" })).ok, true);
  assert.equal((await checkProof("code", {})).ok, true, "code is proved by its checks, as before");
});

test("evidence is cleaned to known text fields", () => {
  assert.deepEqual(cleanEvidence({ id: "  a  b ", extra: 1, url: 5 }), { id: "a b" });
  assert.deepEqual(cleanEvidence("x"), {});
});

test("a claim is nudged once for its evidence, then kept", () => {
  const key = `s:l:${Math.random()}:message`;
  assert.equal(wasNudged(key), false);
  markNudged(key);
  assert.equal(wasNudged(key), true);
  clearNudged(key);
  assert.equal(wasNudged(key), false);
  assert.match(nudge("message"), /sent message's id.*Not checked/s);
});

test("a send through a connected app is read off the log", () => {
  const ev = (seq: number, body: Record<string, unknown>, lane = "l") => ({ seq, ts: 0, lane, actor: { kind: "agent", id: "a", name: "A" }, body }) as unknown as SessionEvent;
  const call = ev(2, { type: "agent.message", text: "", toolCalls: [{ id: "c1", name: "mcp__gmail__send_email", arguments: "{}" }] });
  assert.equal(recordedSend([call, ev(3, { type: "tool.result", callId: "c1", name: "x", output: "sent", isError: false })], "l"), true);
  assert.equal(recordedSend([call, ev(3, { type: "tool.result", callId: "c1", name: "x", output: "denied", isError: true })], "l"), false);
  assert.equal(recordedSend([call, ev(3, { type: "tool.result", callId: "c1", name: "x", output: "sent", isError: false })], "other"), false);
  assert.equal(recordedSend([ev(2, { type: "agent.message", text: "", toolCalls: [{ id: "c9", name: "Bash", arguments: "{}" }] }), ev(3, { type: "tool.result", callId: "c9", name: "Bash", output: "", isError: false })], "l"), false);
});
