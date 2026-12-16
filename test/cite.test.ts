import assert from "node:assert/strict";
import test from "node:test";
import { MAX_PICKED, cleanSideChat, clampPicked, formatCite, formatQuote, sideChatPrompt, sideNote, sourceLabel, type Picked } from "../src/cite.js";

/** Quote, Cite and Side chat's text (cite.ts): what goes in the box, what a side chat is asked, the note that comes back. */
const message: Picked = { source: { kind: "message", seq: 12, who: "Claude" }, text: "The cart rounds twice.\nFix it in totals." };
const file: Picked = { source: { kind: "file", path: "src/cart.ts", from: 12, to: 18 }, text: "const t = a + b;\nreturn t;" };
const diff: Picked = { source: { kind: "diff", path: "src/cart.ts", from: 7, to: 7 }, text: "+  return round(t);" };

test("labels say where the words are from", () => {
  assert.equal(sourceLabel(message.source), "Claude's message");
  assert.equal(sourceLabel(file.source), "src/cart.ts:12-18");
  assert.equal(sourceLabel(diff.source), "the change to src/cart.ts:7");
  assert.equal(sourceLabel({ kind: "message", seq: 1 }), "an earlier message");
});

test("quote: a reply is a block quote, code keeps its lines in a fence, both end on a blank line", () => {
  assert.equal(formatQuote(message), "Claude said:\n> The cart rounds twice.\n> Fix it in totals.\n\n");
  assert.equal(formatQuote(file), "From src/cart.ts:12-18:\n```ts\nconst t = a + b;\nreturn t;\n```\n\n");
  assert.equal(formatQuote({ source: { kind: "message", seq: 1 }, text: "a\n\nb" }), "Earlier:\n> a\n>\n> b\n\n");
});

test("quote: a fence inside the code can't end the quote early", () => {
  const q = formatQuote({ source: { kind: "file", path: "README.md", from: 1, to: 3 }, text: "```sh\nnpm i\n```" });
  assert.ok(q.startsWith("From README.md:1-3:\n````md\n"));
  assert.ok(q.includes("\n````\n\n"));
});

test("quote: nothing selected is nothing to put in the box; a runaway selection is cut and says so", () => {
  assert.equal(formatQuote({ ...message, text: "  \n " }), "");
  const q = formatQuote({ ...message, text: "x".repeat(MAX_PICKED + 50) });
  assert.match(q, /\(cut short\)/);
  assert.ok(q.length < MAX_PICKED + 120);
  assert.deepEqual(clampPicked("\n\n hi \n\n"), { text: " hi", cut: false });
});

test("cite: a file range is a pointer with no words, a reply keeps the start of them", () => {
  assert.equal(formatCite(file), "`src/cart.ts:12-18` ");
  assert.equal(formatCite(diff), "`src/cart.ts:7` (in the change) ");
  assert.equal(formatCite(message), '[Claude\'s message: "The cart rounds twice. Fix it in totals."] ');
  const long = formatCite({ ...message, text: "word ".repeat(60) });
  assert.match(long, /\.\.\."\] $/);
  assert.ok(long.length < 140);
});

test("side chat: the prompt holds the picked words, what is around them and the turns, never more than the caps", () => {
  const { system, prompt } = sideChatPrompt({ picked: file, around: "line a\nconst t = a + b;\nreturn t;\nline z", turns: [{ q: "why?", a: "because" }], question: "and now?" });
  assert.match(system, /side question/);
  assert.match(prompt, /Picked from src\/cart\.ts:12-18/);
  assert.match(prompt, /<picked>\nconst t = a \+ b;/);
  assert.match(prompt, /<around>\nline a/);
  assert.match(prompt, /Question: why\?\nAnswer: because/);
  assert.ok(prompt.endsWith("Question: and now?"));
  const same = sideChatPrompt({ picked: file, around: file.text, turns: [], question: "q" });
  assert.doesNotMatch(same.prompt, /<around>/);
  const turns = Array.from({ length: 20 }, (_, i) => ({ q: `q${i}`, a: `a${i}` }));
  const cut = sideChatPrompt({ picked: file, turns, question: "q" }).prompt;
  assert.doesNotMatch(cut, /Question: q11\n/);
  assert.match(cut, /Question: q12\n/);
});

test("sent back: a note with each answered question, and nothing when none was answered", () => {
  assert.equal(sideNote(file, [{ q: "why?", a: "" }]), "");
  assert.equal(sideNote(file, [{ q: "why  twice?", a: " Because. " }, { q: "and?", a: "Done." }]), "Side note on src/cart.ts:12-18:\nQ: why twice?\nA: Because.\n\nQ: and?\nA: Done.\n\n");
});

test("the server's check: shape, clamps and friendly refusals", () => {
  const ok = cleanSideChat({ text: "hi", source: { kind: "file", path: "a.ts", from: 5, to: 2 }, question: " why? ", turns: [{ q: "a", a: "b" }, { q: 1 }, null], around: "ctx" });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.input.picked.source, { kind: "file", path: "a.ts", from: 5, to: 5 });
    assert.equal(ok.input.question, "why?");
    assert.deepEqual(ok.input.turns, [{ q: "a", a: "b" }]);
    assert.equal(ok.input.around, "ctx");
  }
  assert.deepEqual(cleanSideChat({ text: "x", source: { kind: "message", seq: 1 }, question: " " }), { ok: false, error: "Ask something." });
  assert.deepEqual(cleanSideChat({ text: "", source: { kind: "message", seq: 1 }, question: "q" }), { ok: false, error: "Pick some text first." });
  assert.deepEqual(cleanSideChat({ text: "x", source: { kind: "pdf" }, question: "q" }), { ok: false, error: "Pick some text first." });
  assert.deepEqual(cleanSideChat({ text: "x", source: { kind: "file", path: "" }, question: "q" }), { ok: false, error: "Which file?" });
});
