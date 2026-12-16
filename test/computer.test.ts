// Computer use that's safe to watch and take over (src/runner/computer.ts): the person's mouse and keys win, a send, post, buy or
// delete waits a few seconds for them to stop it, and each action is told before it goes, for the overlay on the screen. On the
// stand-in screen (FRIDAY_COMPUTER_FAKE), with the person's input given by setIdleSource: nothing here moves a real mouse.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { computerAsk } from "../src/agent-mesh.js";
import {
  act,
  commitKind,
  computerSpeed,
  computerTiming,
  jpegSize,
  labelFor,
  onComputerEvent,
  resumeComputer,
  sayUsing,
  setIdleSource,
  stopComputerReview,
  type ComputerEvent,
  type Screen,
} from "../src/runner/computer.js";

let dir = "";
let steps = "";
const was = { ...computerTiming };
const who = { lane: "s1|lc", name: "Claude Code" };

/** When the person last touched the mouse or keys (epoch ms), Infinity while they still are, 0 for this computer can't say. */
let personAt = 0;
let events: ComputerEvent[] = [];
let off: () => void = () => {};

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "friday-computer-"));
  Object.assign(computerTiming, { holdMs: 250, holdMaxMs: 1500, reviewMs: 300, pollMs: 20 });
  setIdleSource(async () => (personAt === 0 ? null : personAt === Infinity ? 0 : Math.max(0, Date.now() - personAt)));
  off = onComputerEvent((e) => events.push(e));
});
after(async () => {
  off();
  setIdleSource(null);
  Object.assign(computerTiming, was);
  delete process.env.FRIDAY_COMPUTER_FAKE;
  await rm(dir, { recursive: true, force: true });
});
let n = 0;
beforeEach(() => {
  steps = path.join(dir, `steps-${++n}.jsonl`);
  process.env.FRIDAY_COMPUTER_FAKE = steps;
  personAt = 0;
  events = [];
});

const did = async () => (await readFile(steps, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as unknown);
const text = (r: { answer: { output?: string; content?: unknown[] } }) => JSON.stringify(r.answer);
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The agent looks; a moment passes, so what the person does next is after it. */
const look = async () => {
  const s = (await act({ action: "screenshot" }, null, undefined, who)).screen!;
  await later(5);
  return s;
};

test("labels: the agent's own few words, or ones made from the action; long ones cut", () => {
  assert.equal(labelFor({ action: "click", label: "  Click   Send " }), "Click Send");
  assert.equal(labelFor({ action: "click" }), "Click");
  assert.equal(labelFor({ action: "type", text: "hello there, this is a long message" }), "Type “hello there, this is a…”");
  assert.equal(labelFor({ action: "key", keys: "cmd+s" }), "Press cmd+s");
  assert.equal(labelFor({ action: "scroll", direction: "up" }), "Scroll up");
  assert.equal(labelFor({ action: "click", label: "x".repeat(100) }).length, 60);
});

test("what commits: the agent's word, else its label's; only a click or a key, never typing or pointing", () => {
  assert.equal(commitKind({ action: "click", commits: "buy" }), "buy");
  assert.equal(commitKind({ action: "click", label: "Click Send" }), "send");
  assert.equal(commitKind({ action: "key", keys: "enter", label: "Press enter to post the reply" }), "post");
  assert.equal(commitKind({ action: "double_click", label: "Delete the file" }), "delete");
  assert.equal(commitKind({ action: "click", label: "Place order" }), "buy");
  assert.equal(commitKind({ action: "click", label: "Open Settings" }), null);
  assert.equal(commitKind({ action: "type", text: "send", label: "Type send", commits: "send" }), null, "typing sends nothing");
  assert.equal(commitKind({ action: "move", label: "Point at Delete" }), null);
});

test("the server passes the label and what it commits, and nothing else made up", () => {
  const r = computerAsk({ action: "click", x: 1, y: 2, label: "Click Send", commits: "send" }, true);
  assert.deepEqual(r.computer, { action: "click", x: 1, y: 2, label: "Click Send", commits: "send" });
  assert.deepEqual(computerAsk({ action: "click", x: 1, y: 2, commits: "launch" }, true).computer, { action: "click", x: 1, y: 2 });
});

test("a JPEG's size from its frame header", () => {
  // SOI, an APP0 of 16 bytes, then SOF0: 720 high, 1280 wide.
  const b = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Array(14).fill(0), 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0xd0, 0x05, 0x00, 0x03]);
  assert.deepEqual(jpegSize(b), { width: 1280, height: 720 });
  assert.equal(jpegSize(Buffer.from([0x89, 0x50, 0x4e, 0x47])), null, "a PNG isn't one");
});

test("each action is told before it goes: where, in the mouse's points, and what; then done", async () => {
  const s = await look();
  assert.ok(s.at, "a screenshot says when it was taken");
  assert.equal(events.length, 0, "looking isn't acting");
  const r = await act({ action: "click", x: 640, y: 400, label: "Click Save" }, s, undefined, who);
  assert.match(text(r), /Did click/);
  const [a, d] = events;
  assert.equal(a!.type, "act");
  assert.deepEqual(a, { ...(a as object), lane: "s1|lc", name: "Claude Code", action: "click", at: { x: 1280, y: 800 }, label: "Click Save", click: true });
  assert.equal(d!.type, "done");
  assert.equal((d as { id: string }).id, (a as { id: string }).id);
  assert.equal((d as { ok: boolean }).ok, true);
  // A drag says where it ends too; typing says what, and presses nothing.
  events = [];
  await act({ action: "drag", x: 0, y: 0, to_x: 100, to_y: 50 }, s, undefined, who);
  assert.deepEqual((events[0] as { to?: unknown }).to, { x: 200, y: 100 });
  events = [];
  await act({ action: "type", text: "hi" }, s, undefined, who);
  assert.deepEqual([(events[0] as { label: string }).label, (events[0] as { click: boolean }).click, (events[0] as { at?: unknown }).at], ["Type “hi”", false, undefined]);
  // Nobody using it any more.
  events = [];
  sayUsing("s1|lc", null);
  assert.deepEqual(events, [{ type: "idle", lane: "s1|lc" }]);
  // The stand-in screen writes them beside its steps, for the e2e.
  await later(20);
  assert.match(await readFile(`${steps}.events`, "utf8"), /"type":"act"/);
});

test("the person always wins: their hand on the mouse, and the agent waits until they stop, then goes on when nothing changed", async () => {
  const s = await look();
  personAt = Date.now() + 5; // just after the agent looked
  await later(10);
  const r = await act({ action: "click", x: 10, y: 10 }, s, undefined, who);
  assert.ok(computerSpeed().last!.waitMs >= computerTiming.holdMs - 30, `waited for quiet (${computerSpeed().last!.waitMs} ms)`);
  assert.match(text(r), /Did click/, "the stand-in screen is the same, so it goes on as asked");
  assert.deepEqual(events.map((e) => e.type), ["held", "resumed", "act", "done"]);
  assert.equal((await did()).length, 1);
});

test("…and when the screen changed meanwhile, nothing is done: the agent gets the screen now to look again", async () => {
  const s = await look();
  const old: Screen = { ...s, data: "b2xk" }; // what the agent saw, before the person's click changed it
  personAt = Date.now();
  const r = await act({ action: "click", x: 10, y: 10 }, old, undefined, who);
  assert.match(text(r), /The person was using the computer, so nothing was done/);
  assert.equal(r.screen!.data, s.data, "the screen now, for its next points");
  assert.deepEqual(await did(), [], "nothing clicked");
  assert.deepEqual(events.map((e) => e.type), ["held", "resumed"]);
  // Typing waits the same way: it would go into whatever they clicked into.
  personAt = Date.now();
  assert.match(text(await act({ action: "type", text: "secret" }, old, undefined, who)), /nothing was done/);
  assert.deepEqual(await did(), []);
});

test("input before the agent last looked, or before Friday's own last action, isn't the person taking over", async () => {
  personAt = Date.now() - 50;
  await later(5);
  const s = await look();
  assert.match(text(await act({ action: "click", x: 1, y: 1 }, s, undefined, who)), /Did click/);
  assert.ok(!events.some((e) => e.type === "held"), "no wait");
  assert.ok(computerSpeed().last!.waitMs < computerTiming.holdMs);
  // A computer that can't say (Wayland): never held.
  personAt = 0;
  assert.match(text(await act({ action: "key", keys: "enter" }, s, undefined, who)), /Did key/);
});

test("still using it after a while: the agent is told to wait, and nothing is done", async () => {
  const s = await look();
  personAt = Infinity;
  const r = await act({ action: "click", x: 1, y: 1 }, s, undefined, who);
  assert.match(text(r), /The person is using the computer, so nothing was done/);
  assert.equal(r.answer.isError, true);
  assert.deepEqual(await did(), []);
});

test("carry on, said by the person, ends the wait at once; Stop ends it too", async () => {
  const s = await look();
  personAt = Infinity;
  setTimeout(() => {
    personAt = Date.now();
    resumeComputer();
  }, 60);
  assert.match(text(await act({ action: "click", x: 1, y: 1 }, s, undefined, who)), /Did click/);
  const held = events.find((e) => e.type === "held") as { ts: number };
  const resumed = events.find((e) => e.type === "resumed") as { ts: number };
  assert.ok(resumed.ts - held.ts < computerTiming.holdMs, `went on when told (${resumed.ts - held.ts} ms)`);
  // Input from before the carry on is forgiven: the next action doesn't wait on it.
  const s2 = (await act({ action: "screenshot" }, null, undefined, who)).screen!;
  personAt = s2.at! - 1;
  events = [];
  await act({ action: "click", x: 1, y: 1 }, s2, undefined, who);
  assert.ok(!events.some((e) => e.type === "held"));

  personAt = Infinity;
  const c = new AbortController();
  setTimeout(() => c.abort(), 40);
  assert.match(text(await act({ action: "click", x: 1, y: 1 }, s2, c.signal, who)), /Stopped/);
  assert.equal((await did()).length, 2);
});

test("a send waits a few seconds first, told as a review with its deadline, then goes", async () => {
  const s = await look();
  const t = Date.now();
  const r = await act({ action: "click", x: 640, y: 400, label: "Click Send", commits: "send" }, s, undefined, who);
  assert.match(text(r), /Did click/);
  assert.ok(Date.now() - t >= computerTiming.reviewMs - 20, `paused for the review (${Date.now() - t} ms)`);
  const rv = events[0] as Extract<ComputerEvent, { type: "review" }>;
  assert.equal(rv.type, "review");
  assert.equal(rv.kind, "send");
  assert.deepEqual(rv.at, { x: 1280, y: 800 });
  assert.ok(rv.deadline >= t + computerTiming.reviewMs - 5 && rv.deadline <= Date.now());
  assert.deepEqual(events.map((e) => e.type), ["review", "act", "done"]);
  assert.equal((await did()).length, 1);
});

test("…Stop (or Esc twice) in those seconds, and it isn't done; the agent is told not to try again", async () => {
  const s = await look();
  setTimeout(() => assert.equal(stopComputerReview(), true), 60);
  const r = await act({ action: "key", keys: "enter", label: "Press enter to send", commits: "send" }, s, undefined, who);
  assert.match(text(r), /stopped this before it went.*Don't do it again/);
  assert.deepEqual(await did(), []);
  assert.deepEqual(events.map((e) => e.type), ["review", "done"]);
  assert.equal((events[1] as { ok: boolean }).ok, false);
  assert.equal(stopComputerReview(), false, "nothing under review now");
});

test("…and the person's hand on the mouse in those seconds: it waits, then doesn't go by itself even on the same screen", async () => {
  const s = await look();
  setTimeout(() => (personAt = Date.now()), 50);
  const r = await act({ action: "click", x: 1, y: 1, label: "Delete the draft", commits: "delete" }, s, undefined, who);
  assert.match(text(r), /in the seconds before it went, so nothing was done/);
  assert.deepEqual(await did(), []);
  assert.deepEqual(events.map((e) => e.type), ["review", "held", "resumed", "done"]);
});

test("the loop's speed is measured: waiting, doing, settling and the screenshot after", async () => {
  const s = await look();
  await act({ action: "move", x: 1, y: 1 }, s, undefined, who);
  const sp = computerSpeed();
  assert.ok(sp.n > 0);
  assert.equal(sp.last!.action, "move");
  assert.ok(sp.last!.settleMs >= 100 && sp.last!.settleMs < 400, `a move settles briefly (${sp.last!.settleMs} ms)`);
  // A wait is waited here, not handed to the system.
  await act({ action: "wait", seconds: 0.1 }, s, undefined, who);
  assert.deepEqual((await did()).length, 1, "only the move was written as steps");
});
