import assert from "node:assert/strict";
import { test } from "node:test";
import { doneJudgeWanted, DONE_NUDGE_HEAD, MAX_DONE_NUDGES } from "../src/agentic.js";
import { goalStalled } from "../src/goal.js";
import { OWED_HEAD, steeredOwed, unansweredOwed } from "../src/engine/hub.js";
import { keepGoingNote, MAX_KEEP_GOING, reportsDone } from "../src/keep-going.js";
import { nudgeLabel } from "../src/nudge-label.js";
import { project, type SessionState } from "../src/session/projection.js";
import { MAIN_LANE, type ActorRef, type EventBody, type SessionEvent } from "../src/types.js";

/**
 * A finished task is never nudged (session engine audit, 2026-12-14; Arun: "not spam with the Friday told to carry on after a finished
 * task"). Friday tells a coding tool to carry on only on clear evidence of unfinished work: its own open plan with no report of the
 * work done, a next step it said it would take and didn't, "partly done", asking whether to go on with work still to do, a board task
 * it took. Never after its last words report the work done, and never twice in a row with nothing done in between.
 */

const human: ActorRef = { id: "u-ada", name: "Ada", kind: "human" };
const tool: ActorRef = { id: "engine", name: "Claude Code", kind: "agent" };
const friday: ActorRef = { id: "friday", name: "Friday", kind: "system" };

function log(rows: [ActorRef, EventBody][]): SessionEvent[] {
  return rows.map(([actor, body], i) => ({ seq: i + 1, ts: Date.now(), actor, body }) as SessionEvent);
}
const todo = (...status: string[]): EventBody => ({ type: "agent.message", text: "", toolCalls: [{ id: "t", name: "todo", arguments: JSON.stringify({ todos: status.map((s, i) => ({ content: `step ${i}`, status: s })) }) }] });
const said = (text: string): EventBody => ({ type: "agent.message", text, toolCalls: [] });
const ran = (command: string): EventBody => ({ type: "agent.message", text: "", toolCalls: [{ id: `b${command.length}`, name: "Bash", arguments: JSON.stringify({ command }) }] });
const start: [ActorRef, EventBody][] = [
  [human, { type: "session.created", title: "t", ownerId: human.id, ownerName: human.name }],
  [human, { type: "instruction", text: "Fix the quoted-field parser and its tests.", interrupt: false }],
  [tool, { type: "run.started", causedBy: 2 }],
  [tool, { type: "instructions.delivered", seqs: [2] }],
];
const at = (...more: [ActorRef, EventBody][]): [SessionState, SessionEvent[]] => {
  const events = log([...start, ...more]);
  return [project("s", events), events];
};

/** Real-shaped last words of finished turns, from Claude Code and Codex. */
const FINISHED = [
  "Done. The parser handles quoted fields now and all 42 tests pass.",
  "All set: I added the retry in src/net.ts. `npm test` passes (118 tests).",
  "Summary of changes:\n- Added the retry\n- Fixed the timeout\n\nI should mention the lint warnings in legacy/ were there before.",
  "Fixed. The build is green.\n\nNext steps you could take:",
  "Implemented the export button and its test. I'll keep an eye on CI.",
  "The change is in place and tests pass. Would you like me to go ahead and also update the docs?",
  "I've implemented the feature and the tests pass. Want me to continue with the refactor of the old module too?",
  "Everything is committed on feat/export. I'll now wait for your review.",
  "Fixed the off-by-one in paginate(). All 12 specs pass.\n\nI'll leave the PR for your review.",
  "What changed:\n- `src/cart.ts`: the total rounds once\n- `test/cart.test.ts`: two new cases\n\nTests: 64 passed.",
];

/** Last words of turns that stopped short, which a nudge is for. */
const UNFINISHED: [string, RegExp][] = [
  ["Let me now run the tests.", /you said what you would do next/],
  ["Fixed the bug. Let me run the tests to confirm.", /you said what you would do next/],
  ["The parser is in. Next I'll add the tests.", /you said what you would do next/],
  ["I've done 2 of the 5 migrations. Should I continue with the rest?", /you asked whether to go on/],
  ["Status: partly done.\nResult: two of the pages are in.", /partly done/],
];

test("finished work, said so in its last words, is never nudged: with its plan done, its last step left in progress, or no plan", () => {
  for (const text of FINISHED) {
    assert.ok(reportsDone(text), `reads as done: ${text}`);
    for (const plan of [[], ["completed", "completed"], ["completed", "in_progress"], ["completed", "completed", "in_progress"]]) {
      const [s, e] = at(...(plan.length ? [[tool, todo(...plan)] as [ActorRef, EventBody]] : []), [tool, ran("npm test")], [tool, said(text)]);
      assert.equal(keepGoingNote(s, e, MAIN_LANE), null, `no nudge (plan ${plan.join(",") || "none"}): ${text}`);
    }
  }
});

test("clear evidence of unfinished work still gets one nudge, saying why", () => {
  for (const [text, why] of UNFINISHED) {
    const [s, e] = at([tool, said(text)]);
    assert.match(keepGoingNote(s, e, MAIN_LANE) ?? "", why, text);
  }
  // Its own plan open, with no report of the work done.
  const [s, e] = at([tool, todo("completed", "pending", "pending")], [tool, said("Wrote the parser.")]);
  assert.match(keepGoingNote(s, e, MAIN_LANE) ?? "", /your plan still has 2 steps open/);
  // Said done, but a step of its plan was never begun: that is explicit, and the person sees it open.
  const [s3, e3] = at([tool, todo("completed", "pending")], [tool, said("Done. The parser is fixed.")]);
  assert.match(keepGoingNote(s3, e3, MAIN_LANE) ?? "", /your plan still has 1 step open/);
  // A step's own "done" is not the task's.
  assert.ok(!reportsDone("Step 3 done."));
  // "Finished the parser, moving on to the lexer next" is a step done, not the task.
  const [s2, e2] = at([tool, todo("completed", "pending")], [tool, said("Finished the parser, moving on to the lexer next.")]);
  assert.match(keepGoingNote(s2, e2, MAIN_LANE) ?? "", /your plan still has 1 step open/);
});

test("a nudge that got no work done is not followed by another, whatever new words came back", () => {
  const nudge: [ActorRef, EventBody] = [friday, { type: "instruction", text: "Keep going: your plan still has 1 step open.", interrupt: false, keepGoing: true }];
  // Told once, it only rephrased its summary: the run ends.
  const [s, e] = at([tool, todo("completed", "pending")], [tool, said("Wrote the parser.")], nudge, [tool, said("I wrote the parser, as said.")]);
  assert.equal(keepGoingNote(s, e, MAIN_LANE), null, "words alone are not progress");
  // Told once, it ran something and is still short: one more.
  const [s2, e2] = at([tool, todo("completed", "pending", "pending")], [tool, said("Wrote the parser.")], nudge, [tool, ran("npm run build")], [tool, said("Built it.")]);
  assert.ok(keepGoingNote(s2, e2, MAIN_LANE), "work done since: it may be told again");
  assert.equal(MAX_KEEP_GOING, 2);
});

test("a message sent mid-turn that the tool answered after is not asked after again; one it never got to is", () => {
  const rows: [ActorRef, EventBody][] = [
    [human, { type: "instruction", text: "also the receipts", interrupt: false }],
    [friday, { type: "instructions.delivered", seqs: [5], steer: true }],
  ];
  const answered = log([...start, ...rows, [tool, said("Took the receipts too. Done: both fixed, tests pass.")]]);
  assert.deepEqual(steeredOwed(answered, MAIN_LANE), [5], "it was slipped in");
  assert.deepEqual(unansweredOwed(answered, MAIN_LANE, steeredOwed(answered, MAIN_LANE)), [], "and answered after: no check");
  const cut = log([...start, [tool, said("Working on the parser.")], ...rows.map(([a, b]) => [a, b.type === "instructions.delivered" ? { ...b, seqs: [6] } : b] as [ActorRef, EventBody])]);
  assert.deepEqual(unansweredOwed(cut, MAIN_LANE, steeredOwed(cut, MAIN_LANE)), [6], "the turn ended as it came in: asked after once");
});

test("the done judge isn't asked about a finished report with nothing failing, and gives at most two nudges with work between", () => {
  const ev = { answer: "Done. All 12 tests pass.", files: [], tests: "pass" as const, commands: [{ command: "npm test", ok: true }], waiting: false };
  const [, e] = at([tool, ran("npm test")], [tool, said(ev.answer)]);
  assert.equal(doneJudgeWanted(e, ev, MAIN_LANE, 3), false, "said done, tests passed: not judged");
  assert.equal(doneJudgeWanted(e, { ...ev, tests: "fail" }, MAIN_LANE, 3), true, "said done, but its tests failed: judged");
  assert.equal(doneJudgeWanted(e, { ...ev, answer: "Wrote the first half." }, MAIN_LANE, 3), true, "no report of done: judged");
  assert.equal(doneJudgeWanted(e, { ...ev, tests: "none", commands: [] }, MAIN_LANE, 3), false, "said done, changed nothing: not judged");
  const files = [{ path: "README.md", additions: 1, deletions: 0, status: "modified" as const, patch: "" }];
  assert.equal(doneJudgeWanted(e, { ...ev, tests: "none", commands: [], files }, MAIN_LANE, 3), true, "said done over changed files, no test run: judged");
  const judged: [ActorRef, EventBody] = [friday, { type: "instruction", text: `${DONE_NUDGE_HEAD}. Done means:\n- x`, interrupt: false, keepGoing: true }];
  const [, e2] = at([tool, said("Wrote half.")], judged, [tool, said("Still on it.")]);
  assert.equal(doneJudgeWanted(e2, { ...ev, answer: "Still on it." }, MAIN_LANE, 3), false, "nothing done since the last one");
  const [, e3] = at([tool, said("Wrote half.")], judged, [tool, ran("npm test")], judged, [tool, ran("npm test")], [tool, said("More.")]);
  assert.equal(doneJudgeWanted(e3, { ...ev, answer: "More." }, MAIN_LANE, 3), false, `${MAX_DONE_NUDGES} a run at most`);
});

test("a goal's nudge isn't sent again when the agent did nothing after the last one", () => {
  const goal: ActorRef = { id: "goal", name: "Goal", kind: "system" };
  const nudged: [ActorRef, EventBody] = [goal, { type: "instruction", text: "The goal for this work isn't met yet", interrupt: false }];
  assert.equal(goalStalled(log([...start, nudged, [tool, said("It's met, I think.")]]), MAIN_LANE), true);
  assert.equal(goalStalled(log([...start, nudged, [tool, ran("npm test")], [tool, said("Fixed the last case.")]]), MAIN_LANE), false);
  assert.equal(goalStalled(log([...start, [tool, said("hi")]]), MAIN_LANE), false, "never nudged");
});

test("each of Friday's messages to the tool is one quiet line saying what it was, not 'carry on' for everything", () => {
  assert.equal(nudgeLabel(`${OWED_HEAD} this came in while you were working:`), "Friday checked it got to what you sent mid-task");
  assert.equal(nudgeLabel("Keep going: your plan still has 2 steps open. Nobody asked you to stop, so carry on", { keepGoing: true }), "Friday asked it to carry on: its plan has 2 steps open");
  assert.equal(nudgeLabel("Keep going: you said what you would do next, but the turn ended before you did it. Nobody asked you to stop"), "Friday asked it to carry on: it said what it would do next, then stopped");
  assert.equal(nudgeLabel("[Friday] You said the tests pass, but `npm test` failed:\n\nx"), "Friday sent back a check that failed");
  assert.equal(nudgeLabel("[Friday] Your last turn stopped on an error (x), so Friday is trying it again."), "Friday tried the turn again after an error");
  assert.equal(nudgeLabel("[Friday] You ran `npm test` 3 times in a row, failing each time with nothing changed. Don't repeat it"), "Friday steered it off a step it kept repeating");
  assert.equal(nudgeLabel("something else"), "Friday sent the agent a note");
  assert.equal(nudgeLabel("[Friday] The deploy settled. Check it now."), "Friday: The deploy settled", "a note of no known kind says its first sentence");
});

test("a file claim's note says which file and whose in its line", async () => {
  const { nudgeLabel } = await import("../src/nudge-label.js");
  const { claimText } = await import("../src/groups.js");
  assert.equal(nudgeLabel(claimText("cart.js", "Tax")), 'Friday told it cart.js is being changed by "Tax"');
});
