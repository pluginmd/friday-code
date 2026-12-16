import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { groupForTest as group } from "../src/client/Activity.js";
import { fridayNote, quietTurn, type RunItem } from "../src/client/activity/fold.js";
import { PeerRow } from "../src/client/activity/messages.js";
import { RunLine } from "../src/client/run-line.js";
import type { EventBody, SessionEvent } from "../src/types.js";

/**
 * A quiet, focused coding session (Arun, 2026-12-16: "feels so cluttered and noisy with all of these notes and BS. The coding session
 * chat should feel really focused and refined"): Friday's notes fold into the turn they belong to, a turn Friday started that came to
 * nothing isn't drawn, and a message between threads leads with the thread's name.
 */
const ada = { id: "u1", name: "Ada", kind: "human" as const };
const friday = { id: "friday", name: "Friday", kind: "system" as const };
const bot = { id: "agent", name: "Claude Code", kind: "agent" as const };
const ev = (seq: number, body: EventBody, actor: SessionEvent["actor"] = bot): SessionEvent => ({ seq, ts: seq * 1000, actor, body }) as SessionEvent;
const ask = (seq: number, text: string, actor: SessionEvent["actor"] = ada) => ev(seq, { type: "instruction", text, interrupt: false } as EventBody, actor);
const say = (seq: number, text: string, toolCalls: unknown[] = []) => ev(seq, { type: "agent.message", text, toolCalls } as EventBody);
const start = (seq: number, causedBy: number) => ev(seq, { type: "run.started", causedBy } as EventBody);
const end = (seq: number, outcome = "done") => ev(seq, { type: "run.ended", outcome } as EventBody);
const diff = (seq: number, path: string) => ev(seq, { type: "agent.diff", files: [{ path, additions: 1, deletions: 0, patch: `+${seq}` }] } as EventBody);
const CODING = { key: 0, skip: () => false, notes: true };
const runs = (items: ReturnType<typeof group>) => items.filter((it): it is RunItem => it.kind === "run");
const rows = (items: ReturnType<typeof group>) => items.flatMap((it) => (it.kind === "event" ? [it.ev.seq] : []));

test("Friday's note mid-turn is the turn's own: the reply isn't cut in two, and the note goes with its steps", () => {
  const events = [
    ask(1, "Fix the login bug"),
    start(2, 1),
    say(3, "", [{ id: "c1", name: "Bash", arguments: '{"command":"npm test"}' }]),
    ask(4, "[Friday] You ran `npm test` three times with the same result.", friday),
    say(5, "Found it: the token check was inverted. Fixed."),
    end(6),
  ];
  const items = group(events, false, undefined, CODING);
  assert.equal(runs(items).length, 1, "one block for the turn");
  assert.deepEqual(runs(items)[0]!.notes?.map((e) => e.seq), [4]);
  assert.equal(runs(items)[0]!.closedBy, undefined, "nothing closed it");
  assert.deepEqual(rows(items), [1], "the note is no row of its own");
  // A crew's chat (no `notes`) keeps the note's own line, as before.
  assert.equal(runs(group(events, false)).length, 2);
});

test("a note between turns is a row until the turn it starts opens, then that turn's", () => {
  const before = [ask(1, "Add the export"), start(2, 1), say(3, "Added the export button."), end(4), ev(5, { type: "instruction", text: "Keep going: the task isn't done yet.", interrupt: false, keepGoing: true } as EventBody, friday)];
  assert.deepEqual(rows(group(before, false, undefined, CODING)), [1, 5], "waiting, it shows");
  const after = [...before, start(6, 5), say(7, "", [{ id: "c2", name: "Edit", arguments: '{"file_path":"a.ts"}' }]), diff(8, "a.ts"), say(9, "Wired the export to the menu as well, and the tests pass now."), end(10)];
  const items = group(after, false, undefined, CODING);
  assert.deepEqual(rows(items), [1], "taken into the turn");
  const second = runs(items)[1]!;
  assert.deepEqual(second.notes?.map((e) => e.seq), [5]);
  assert.equal(second.nudged, true, "started by Friday");
  assert.equal(second.ask?.text, "Add the export", "still about the person's ask");
  // A person speaking after the note keeps it where it was said.
  const spoke = [...before, ask(6, "Also the CSV"), start(7, 6), say(8, "Done."), end(9)];
  assert.deepEqual(rows(group(spoke, false, undefined, CODING)), [1, 5, 6]);
});

test("a coding tool compacting mid-turn folds into the turn", () => {
  const events = [ask(1, "Refactor"), start(2, 1), say(3, "", [{ id: "c1", name: "Read", arguments: '{"file_path":"a.ts"}' }]), ev(4, { type: "context.compacted", tool: "claude", before: 150_000, auto: true } as EventBody), say(5, "Refactored the module."), end(6)];
  const items = group(events, false, undefined, CODING);
  assert.equal(runs(items).length, 1);
  assert.deepEqual(runs(items)[0]!.notes?.map((e) => e.seq), [4]);
});

test("a quiet turn Friday started is not drawn, nor the note that started it; one that changed files, failed or the person started is", () => {
  const first = [ask(1, "Ship it"), start(2, 1), say(3, "Shipped: the build is green and the PR is open."), end(4)];
  const nudge = ask(5, "[Friday] It's been 50 minutes: time to check where it stands.", friday);
  const quiet = [...first, nudge, start(6, 5), say(7, "NO_REPLY"), end(8)];
  let items = group(quiet, false, undefined, CODING);
  assert.equal(runs(items).length, 1, "the quiet turn is gone");
  assert.deepEqual(rows(items), [1], "and its note with it");
  assert.equal(runs(group(quiet, false)).length, 2, "a crew's chat is as it was");
  // "Nothing to do." is quiet too; empty as well.
  assert.equal(runs(group([...first, nudge, start(6, 5), say(7, "Nothing to do."), end(8)], false, undefined, CODING)).length, 1);
  // Changed a file: shown.
  items = group([...first, nudge, start(6, 5), say(7, "Done."), diff(8, "b.ts"), end(9)], false, undefined, CODING);
  assert.equal(runs(items).length, 2);
  // Failed: shown.
  assert.equal(runs(group([...first, nudge, start(6, 5), say(7, "NO_REPLY"), end(8, "error")], false, undefined, CODING)).length, 2);
  // A step failed on the way, though it ended "done" with a word: shown.
  const failed = ev(8, { type: "tool.result", callId: "c9", name: "Bash", output: "exit 1", isError: true } as EventBody);
  assert.equal(runs(group([...first, nudge, start(6, 5), say(7, "", [{ id: "c9", name: "Bash", arguments: '{"command":"npm test"}' }]), failed, say(9, "Done."), end(10)], false, undefined, CODING)).length, 2);
  // Said something worth reading: shown.
  assert.equal(runs(group([...first, nudge, start(6, 5), say(7, "The deploy is still waiting on the review from the platform team before it can go."), end(8)], false, undefined, CODING)).length, 2);
  // The person's own short ask and its short answer: shown.
  assert.equal(runs(group([...first, ask(5, "ok?"), start(6, 5), say(7, "Yes."), end(8)], false, undefined, CODING)).length, 2);
  // Still at work: never hidden.
  assert.equal(quietTurn({ kind: "run", lane: "main", key: 7, messages: [], diffs: [], ended: null, streaming: true, decided: [], asked: [], nudged: true }), false);
});

test("an older log's \"[Friday] …\" in the person's name is Friday's note, not the person speaking", () => {
  assert.equal(fridayNote(ask(1, "[Friday] Your last turn stopped on an error. Try again.")), true);
  assert.equal(fridayNote(ask(1, "Fix the login bug")), false);
  assert.equal(fridayNote(ev(1, { type: "instruction", text: "[Friday] hi", interrupt: false, peer: { fromSid: "s", fromTitle: "t", fromName: "n", by: { id: "u", name: "u" } } } as EventBody, friday)), false, "another thread's message is its own card");
});

test("a settled turn's line counts Friday's notes beside its steps", () => {
  const html = renderToStaticMarkup(
    createElement(RunLine, {
      blocks: [],
      live: false,
      took: 0,
      asides: [
        { key: 4, name: "friday", what: "Friday steered it off a step it kept repeating", text: "[Friday] You ran …" },
        { key: 5, name: "friday", what: "Friday sent it back: the task isn't done yet", text: "Keep going: the task isn't done yet" },
        { key: 6, name: "context", what: "Compacted its context from 150k tokens", text: "Compacted its context from 150k tokens" },
      ],
    }),
  );
  assert.match(html, /2 Friday notes/);
  assert.doesNotMatch(html, /Thought/);
});

test("a message between threads leads with the thread's name, never the tool's", () => {
  const row = (out: boolean, open = false) =>
    renderToStaticMarkup(createElement(PeerRow, { open, tool: "claude", out, title: "Fix the flaky checkout test on Safari", by: out ? "Sent by Claude Code" : "Claude Code in Fix the flaky checkout test on Safari", first: "Can you take the Safari run?", at: "2:14 PM", text: "Can you take the Safari run?", note: "", waiting: false, actions: null, openSid: null }));
  const inbound = row(false);
  assert.match(inbound, /peer-row-src[^>]*>Fix the flaky checkout test on Safari</);
  assert.doesNotMatch(inbound, /Claude Code ·/);
  assert.match(row(true), /→ <!-- -->Fix the flaky checkout test on Safari|→ Fix the flaky checkout test on Safari/);
  // Opened, who sent it, small and muted where the first words were.
  assert.match(row(false, true), /peer-row-first">Claude Code in Fix the flaky/);
});

test("between threads, the folded talk card names each thread with its tool's mark, not \"Claude Code and Ada's Claude Code\"", async () => {
  const { pieceOf } = await import("../src/client/Teammates.js");
  const peer = { fromSid: "t1", fromTitle: "Hunt: live status and panels", fromLane: "main", fromName: "Ada's Claude Code", by: { id: "u1", name: "Ada" } };
  const got = pieceOf(ev(1, { type: "instruction", text: "Done.", interrupt: false, peer } as EventBody, friday));
  assert.deepEqual(got.who, [{ lane: "", name: "Hunt: live status and panels", tool: "claude" }]);
  const sent = pieceOf(ev(2, { type: "peer.sent", to: { sid: "t2", title: "Hunt: session lifecycle", lane: "main", name: "Codex" }, text: "Take hub.ts as is.", held: false } as EventBody, bot));
  assert.deepEqual(sent.who, [{ lane: "", name: "Hunt: session lifecycle", tool: "codex" }]);
});

test("a message sent while the agent works waits at the chat's end, then stays where the agent read it", () => {
  const delivered = (seq: number, seqs: number[]) => ev(seq, { type: "instructions.delivered", seqs } as EventBody);
  const base = [ask(1, "Fix the login bug"), start(2, 1), say(3, "", [{ id: "c1", name: "Bash", arguments: '{"command":"npm test"}' }]), ask(4, "also check the signup form"), say(5, "Still on the tests")];
  // Queued: the turn is one block, the message is the chat's last thing.
  let items = group(base, true, undefined, CODING);
  assert.equal(runs(items).length, 1, "the turn isn't cut in two by the waiting message");
  assert.equal(items.at(-1)!.kind === "event" && (items.at(-1) as { ev: SessionEvent }).ev.seq, 4, "the queued message is last");
  // Read after the turn ended: under that turn, before the next one.
  const read = [...base, end(6), delivered(7, [4]), start(8, 4), say(9, "Signup checked.")];
  items = group(read, false, undefined, CODING);
  const order = items.map((it) => (it.kind === "event" ? `m${it.ev.seq}` : it.kind === "run" ? `r${it.messages[0]?.seq}` : "n"));
  assert.deepEqual(order.filter((x) => x !== "n"), ["m1", "r3", "m4", "r9"]);
  // Taken back while it waited: gone from the chat (its words went back to the box).
  items = group([...base, ev(6, { type: "instruction.withdrawn", seq: 4 } as EventBody, ada)], true, undefined, CODING);
  assert.ok(!rows(items).includes(4));
  // Said to steer mid-turn (an interrupt), it is where it was said, as before.
  items = group([ask(1, "Fix it"), start(2, 1), say(3, "On it"), ev(4, { type: "instruction", text: "stop, wrong file", interrupt: true } as EventBody, ada), say(5, "Switching")], true, undefined, CODING);
  assert.equal(runs(items).length, 2);
});

test("a message handed to the turn mid-step waits at the end until the agent comes to it", () => {
  const steer = (seq: number, seqs: number[]) => ev(seq, { type: "instructions.delivered", seqs, steer: true } as EventBody);
  const base = [ask(1, "Fix the login bug"), start(2, 1), say(3, "", [{ id: "c1", name: "Bash", arguments: '{"command":"npm run build"}' }]), ask(4, "use the new token helper"), steer(5, [4])];
  const order = (items: ReturnType<typeof group>) => items.map((it) => (it.kind === "event" ? `m${it.ev.seq}` : it.kind === "run" ? `r${it.messages[0]?.seq ?? "live"}` : "n")).filter((x) => x !== "n");
  // Handed, not come to: one block for the turn, the message last.
  assert.deepEqual(order(group(base, true, undefined, CODING)), ["m1", "r3", "m4"]);
  // The agent's next words read it: the message where it was read, what it said after under it.
  assert.deepEqual(order(group([...base, say(6, "Switching to the new helper.")], true, undefined, CODING)), ["m1", "r3", "m4", "r6"]);
  // The turn ends before it says anything more: the message after the turn's block, which ends as it was.
  const ended = group([...base, end(6)], false, undefined, CODING);
  assert.deepEqual(order(ended), ["m1", "r3", "m4"]);
  assert.ok(runs(ended)[0]!.ended, "the turn's block still has its end");
});
