// Details' Messages list (issue #59) lists what the person sent, as the chat draws it: picked from the feed's drawn items, in send
// order, numbered from 1, with one-line previews. Nothing an agent, Friday or another thread said.
import assert from "node:assert/strict";
import test from "node:test";
import { sentMessages, sameSent } from "../src/client/sent-messages.js";
import { previewOf } from "../src/client/sent-preview.js";
import type { FeedItem } from "../src/client/activity/fold.js";
import type { SessionEvent } from "../src/types.js";

const me = { kind: "human", id: "u1", name: "Ada" } as SessionEvent["actor"];
const friday = { kind: "system", id: "friday", name: "Friday" } as SessionEvent["actor"];
let seq = 0;
const ev = (body: Record<string, unknown>, actor = me, lane?: string): FeedItem => ({ kind: "event", ev: { seq: ++seq, ts: seq, actor, body: { type: "instruction", interrupt: false, ...body } as SessionEvent["body"], ...(lane ? { lane } : {}) } });
const none = () => false;

test("only the person's own instructions, by seq, numbered from 1", () => {
  seq = 0;
  const a = ev({ text: "Fix the **flaky** tests" });
  const keep = ev({ text: "[Friday] carry on", keepGoing: true }, me);
  const note = ev({ text: "Check failed", check: "npm test" }, friday);
  const peer = ev({ text: "From another thread", peer: { fromSid: "x" } });
  const approval = ev({ text: "yes", approval: { id: "a", approve: true } });
  const session = ev({ text: "[session] Resume" });
  const b = ev({ text: "Then `rerun` them" }, me, "codex");
  const run: FeedItem = { kind: "notes", evs: [] };
  // Drawn out of order (finishing order moves turns): the list is by seq.
  const list = sentMessages([b, run, keep, note, peer, approval, session, a], none);
  assert.deepEqual(list.map((m) => [m.n, m.seq, m.lane, previewOf(m.text, m.attachments)]), [
    [1, 1, "main", "Fix the flaky tests"],
    [2, 7, "codex", "Then rerun them"],
  ]);
});

test("previews: markdown flattened, code-only, attachment-only, clipped by grapheme", () => {
  assert.equal(previewOf("# Title\n\n- one\n- two", 0), "Title - one - two");
  assert.equal(previewOf("```ts\nconst a = 1\n```", 0), "Code block");
  assert.equal(previewOf("", 2), "2 attachments");
  assert.equal(previewOf("", 1), "1 attachment");
  const long = `${"word ".repeat(60)}👩‍👩‍👧`;
  const p = previewOf(long, 0);
  assert.ok(p.endsWith("…"));
  assert.ok([...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(p)].length <= 140);
});

test("attachments counted, queued marked from the feed's own pending check", () => {
  seq = 0;
  const a = ev({ text: "Here are screenshots", attachments: [{ id: "1" }, { id: "2" }] });
  const b = ev({ text: "and one more thing" });
  const list = sentMessages([a, b], (_lane, s) => s === 2);
  assert.equal(list[0]!.attachments, 2);
  assert.equal(list[0]!.queued, false);
  assert.equal(list[1]!.queued, true);
  assert.ok(sameSent(list, sentMessages([a, b], (_l, s) => s === 2)));
  assert.ok(!sameSent(list, sentMessages([a, b], none)));
});
