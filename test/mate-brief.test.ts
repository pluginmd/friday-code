// The morning brief per mate (spec 28, behaviour 10): did, skipped and why, waits on you; a parked hand-over leads; notes and offers
// a mate kept while the person was away appear here.
import assert from "node:assert/strict";
import test from "node:test";
import { mateBriefs, skipLine } from "../src/mate-brief.js";
import { readAsk } from "../src/overnight.js";
import { briefWorthPosting, teamBrief } from "../src/team-away.js";
import type { SessionEvent, TeamBrief } from "../src/types.js";

const T0 = 1_000_000;
const ev = (seq: number, ts: number, body: SessionEvent["body"], lane = "l1"): SessionEvent => ({ seq, ts, lane, actor: { id: "x", name: "Ivy", kind: "agent" }, body }) as SessionEvent;
const mates = [{ id: "ivy", name: "Ivy", lane: "l1" }, { id: "milo", name: "Milo", lane: "l2" }];
const base: Pick<TeamBrief, "done" | "failed" | "waiting" | "assumptions" | "overnight" | "stops"> = { done: [], failed: [], waiting: [], assumptions: [] };

test("a step left alone says what it was and why, in the words of the mock", () => {
  assert.equal(skipLine("Ivy", "money", "invoice:Brightline"), "Did not pay Brightline. Money always waits for you.");
  assert.equal(skipLine("Ivy", "outside", "mail:Northwind"), "Did not email Northwind. That goes outside your team, so Ivy waited for you.");
  assert.equal(skipLine("Ivy", "money", undefined, "card charge 114"), "Did not pay card charge 114. Money always waits for you.");
  assert.equal(skipLine("Ivy", "outside", "slack:launch"), "Did not post in #launch. That goes outside your team, so Ivy waited for you.");
  assert.equal(skipLine("Ivy", "outside", "github:someone/else", undefined, readAsk), "Did not reply on someone/else. That goes outside your team, so Ivy waited for you.");
  assert.equal(skipLine("Ivy", "ship", "github:acme/web"), "Did not ship on acme/web. Shipping waits for you.");
});

test("each mate's part: what it did, what it skipped and why, what waits; a parked step leads the list", () => {
  const places = [
    {
      sid: "team",
      room: null,
      lanes: { ivy: "l1", milo: "l2" },
      events: [
        ev(1, T0 + 10, { type: "engine.approval", id: "a1", scope: "commands", items: ["Brightline"], guard: "money", target: "invoice:Brightline" } as never),
        ev(2, T0 + 20, { type: "engine.approval", id: "a2", scope: "commands", items: ["post"], guard: "outside", target: "slack:updates" } as never),
        ev(3, T0 + 30, { type: "instruction", text: "yes", interrupt: false, approval: { id: "a2", approve: true } } as never, "l1"),
        ev(4, T0 + 40, { type: "mate.note", mate: "ivy", name: "Ivy", text: "The staging deploy is stuck.", held: true } as never),
        ev(5, T0 + 50, { type: "mate.note", mate: "ivy", name: "Ivy", text: "Three renewals are due. I can draft them.", held: true, offer: { id: "g1", task: "Draft them" } } as never),
        ev(6, T0 + 60, { type: "mate.note", mate: "ivy", name: "Ivy", text: "An offer already answered.", held: true, offer: { id: "g2", task: "x" } } as never),
        ev(7, T0 + 70, { type: "mate.suggestion.answered", id: "g2", state: "dismissed" } as never),
        ev(8, T0 + 80, { type: "mate.note", mate: "ivy", name: "Ivy", text: "Before the window.", held: true } as never),
      ].map((e, i) => (i === 7 ? { ...e, ts: 5 } : e)),
    },
  ];
  const per = mateBriefs(
    places,
    mates,
    { ...base, done: [{ lane: "l1", name: "Ivy", title: "sorted 23 emails", seq: 9 }, { lane: "l1", name: "Ivy", title: "fixed the flaky test", pr: "https://github.com/acme/web/pull/484", seq: 10 }], waiting: [{ lane: "l1", name: "Ivy", text: "send the update?", seq: 11 }], failed: [{ lane: "l2", name: "Milo", title: "Export the report", why: "Needs a Zendesk sign-in", seq: 12 }] },
    [{ lane: "l1", text: "Sign in to Zendesk to continue. Ivy left this step for you and did the rest.", seq: 13 }],
    T0,
    T0 + 100,
  );
  const ivy = per.find((m) => m.lane === "l1")!;
  assert.deepEqual(ivy.did.map((d) => d.text), ["Sorted 23 emails", "Fixed the flaky test (pull request #484)"]);
  assert.deepEqual(ivy.skipped.map((s) => s.text), ["Did not pay Brightline. Money always waits for you."], "the one nobody said yes to; the one allowed is not skipped");
  assert.deepEqual(ivy.waits.map((w) => w.kind), ["handover", "question", "offer"], "a parked hand-over leads");
  assert.equal(ivy.waits[2]!.offer?.id, "g1");
  assert.equal(ivy.waits.some((w) => w.text === "An offer already answered."), false);
  assert.deepEqual(ivy.noticed.map((n) => n.text), ["The staging deploy is stuck."], "notes kept while away, nothing before the stretch");
  assert.deepEqual(per.find((m) => m.lane === "l2")!.skipped.map((s) => s.text), ["Did not finish: Export the report. Needs a Zendesk sign-in"]);
  assert.deepEqual(per.map((m) => m.lane), ["l1", "l2"], "in the crew's order");
});

test("teamBrief carries each mate's part and a brief with only a kept note is worth posting", () => {
  const events = [ev(1, T0 + 40, { type: "mate.note", mate: "ivy", name: "Ivy", text: "The staging deploy is stuck.", held: true } as never)];
  const b = teamBrief([{ sid: "team", room: null, events, lanes: { ivy: "l1" } }], [mates[0]!], T0, T0 + 100);
  assert.equal(b.mates?.length, 1);
  assert.equal(briefWorthPosting(b), true);
  const quiet = teamBrief([{ sid: "team", room: null, events: [], lanes: { ivy: "l1" } }], [mates[0]!], T0, T0 + 100);
  assert.equal(quiet.mates, undefined);
});
