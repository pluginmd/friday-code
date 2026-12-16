import assert from "node:assert/strict";
import test from "node:test";
import { ADAPTERS, codexExec, codexThreadName, PROMPT_MARK, type TurnSpec } from "../src/runner/adapters.js";

// Arun, 2026-11-17: "how to avoid this appearing in the codex chat thing", of a Codex Recents full of Friday's own words.
const spec = (o: Partial<TurnSpec> = {}): TurnSpec => ({ prompt: "Fix the cart total", resumeId: null, mode: "plan", system: 'You are working inside a Friday session.\nSay "hi".', ...o });

test("codex exec: its first turn carries Friday's note as its developer instructions, so the conversation is named after the message", () => {
  const t = spec();
  const args = codexExec.args(t);
  const i = args.indexOf("-c", args.findIndex((a) => a.startsWith("developer_instructions=")) - 1);
  assert.equal(args[i + 1], `developer_instructions=${JSON.stringify(t.system)}`);
  assert.ok(args.indexOf(args[i + 1]!) < args.indexOf("exec"), "a setting of codex itself, before exec");
  assert.equal(codexExec.stdin(t), "Fix the cart total");
});

test("codex exec: a note new to a resumed Codex conversation still leads the message, and a resumed turn without one is the message alone", () => {
  const t = spec({ resumeId: "abc", withSystem: true });
  assert.ok(!codexExec.args(t).some((a) => a.startsWith("developer_instructions=")));
  assert.equal(codexExec.stdin(t), `${t.system}\n\n${PROMPT_MARK}\nFix the cart total`);
  assert.equal(codexExec.stdin(spec({ resumeId: "abc" })), "Fix the cart total");
});

test("codex exec: a note too long for a command line leads the message instead", () => {
  const t = spec({ system: "x".repeat(200_000) });
  assert.ok(!codexExec.args(t).some((a) => a.startsWith("developer_instructions=")));
  assert.ok(codexExec.stdin(t).includes(PROMPT_MARK));
});

test("a one-off question isn't kept as a conversation: --ephemeral for Codex, --no-session-persistence for Claude Code, unless refused", () => {
  assert.ok(codexExec.args(spec({ ephemeral: true })).includes("--ephemeral"));
  assert.ok(!codexExec.args(spec()).includes("--ephemeral"));
  assert.ok(!codexExec.args(spec({ ephemeral: true, skip: ["--ephemeral"] })).includes("--ephemeral"));
  assert.ok(ADAPTERS.claude.args(spec({ ephemeral: true })).includes("--no-session-persistence"));
  assert.ok(!ADAPTERS.claude.args(spec()).includes("--no-session-persistence"));
  assert.ok(codexExec.optional?.includes("--ephemeral") && ADAPTERS.claude.optional?.includes("--no-session-persistence"));
});

/** The app-server's conversation as Friday opens it: what Friday writes, answered as Codex `version` would answer. */
function appServer(t: TurnSpec, version: string) {
  const sent: any[] = [];
  const parse = ADAPTERS.codex.parser(t, { cwd: "/tmp/x", write: (l) => void sent.push(JSON.parse(l)), end: () => {} });
  parse(JSON.stringify({ id: 0, result: { userAgent: `friday/${version} (Mac OS 27.0.0; arm64) unknown (friday; 1)` } }));
  const start = sent.find((m) => m.method === "thread/start");
  if (start) parse(JSON.stringify({ id: start.id, result: { thread: { id: "t1" } } }));
  const turn = sent.find((m) => m.method === "turn/start");
  const named = sent.find((m) => m.method === "thread/name/set");
  return { start: start?.params, text: turn?.params?.input?.[0]?.text as string | undefined, named: named?.params as { threadId: string; name: string } | undefined };
}

// Arun, 2026-12-15: a Codex Recents of "[Friday] Your lane is on Full access…", the mode line that leads a turn's message.
test("app-server: a new conversation is named after the person's message, never Friday's lead-in", () => {
  const lead = '[Friday] Your lane is on Full access. Change files, run commands…\n\n[Friday] Threads linked to this one: "A" (Codex).';
  const { named } = appServer(spec({ prompt: `${lead}\n\nFix the cart total\nand its tests` }), "0.177.4");
  assert.deepEqual(named, { threadId: "t1", name: "Fix the cart total" });
  assert.equal(appServer(spec({ prompt: lead, ephemeral: true }), "0.177.4").named, undefined, "a one-off question isn't kept, so isn't named");
});

// Arun, 2026-12-15: "these should not be appearing within codex app": each turn's conversation is archived when it ends, and
// unarchived before it is resumed; named after its Friday thread's title.
test("app-server: a conversation is named for its thread's title, archived as its turn ends, and unarchived before a resume", () => {
  const sent: any[] = [];
  const t = spec({ title: "Linking and VM setup UI", prompt: "[Friday] Your lane is on Full access.\n\nGo" });
  const parse = ADAPTERS.codex.parser(t, { cwd: "/tmp/x", write: (l) => void sent.push(JSON.parse(l)), end: () => {} });
  parse(JSON.stringify({ id: 0, result: { userAgent: "friday/0.177.4 (Mac OS 27.0.0; arm64)" } }));
  const start = sent.find((m) => m.method === "thread/start");
  parse(JSON.stringify({ id: start.id, result: { thread: { id: "t1" } } }));
  assert.deepEqual(sent.find((m) => m.method === "thread/name/set")?.params, { threadId: "t1", name: "Linking and VM setup UI" });
  const turn = sent.find((m) => m.method === "turn/start");
  parse(JSON.stringify({ id: turn.id, result: { turn: { id: "u1" } } }));
  parse(JSON.stringify({ method: "turn/completed", params: { threadId: "t1", turn: { id: "u1", status: "completed" } } }));
  assert.deepEqual(sent.at(-1), { id: sent.at(-1).id, method: "thread/archive", params: { threadId: "t1" } });

  const again: any[] = [];
  const next = ADAPTERS.codex.parser(spec({ resumeId: "t1" }), { cwd: "/tmp/x", write: (l) => void again.push(JSON.parse(l)), end: () => {} });
  next(JSON.stringify({ id: 0, result: { userAgent: "friday/0.177.4 (Mac OS 27.0.0; arm64)" } }));
  const un = again.find((m) => m.method === "thread/unarchive");
  assert.deepEqual(un?.params, { threadId: "t1" });
  assert.ok(!again.some((m) => m.method === "thread/resume"), "resumed only once it is unarchived");
  next(JSON.stringify({ id: un.id, error: { code: -32600, message: "not archived" } }));
  assert.equal(again.at(-1).method, "thread/resume");
  next(JSON.stringify({ id: again.at(-1).id, result: { thread: { id: "t1" } } }));
  assert.ok(!again.some((m) => m.method === "thread/name/set"), "a resumed conversation keeps its name");
});

test("codexThreadName: the message after the mark, Friday's paragraphs dropped, one line of at most 80 characters", () => {
  assert.equal(codexThreadName(`[Friday] Your lane is on Plan.\n\nAdd a  dark   mode`), "Add a dark mode");
  assert.equal(codexThreadName(`You are working inside a Friday session.\n\nRules\n\n${PROMPT_MARK}\nShip it`), "Ship it");
  assert.equal(codexThreadName("[Friday] Your lane is on Full access."), "");
  assert.equal(codexThreadName("[Friday] You are joining it.\n\nWhat the agents have done:\n- a\n\nNow, the new message:\nReview the GPU code"), "Review the GPU code");
  const long = codexThreadName("x".repeat(200));
  assert.equal(long.length, 80);
  assert.ok(long.endsWith("…"));
});

test("app-server: a new conversation takes Friday's note as developerInstructions, and the message goes alone", () => {
  const t = spec();
  const { start, text } = appServer(t, "0.166.0");
  assert.equal(start.developerInstructions, t.system);
  assert.equal(start.ephemeral, undefined);
  assert.equal(text, "Fix the cart total");
});

test("app-server: a one-off question starts an ephemeral conversation", () => {
  assert.equal(appServer(spec({ ephemeral: true }), "0.166.0").start.ephemeral, true);
});

test("app-server: a Codex from before developerInstructions has the note lead the message, as before", () => {
  const t = spec();
  const { start, text } = appServer(t, "0.50.0");
  assert.equal(start.developerInstructions, undefined);
  assert.equal(text, `${t.system}\n\n${PROMPT_MARK}\nFix the cart total`);
});

test("a note carrying an earlier conversation still leads the message, where it can be read back and carried on", () => {
  const t = spec({ system: "You are working inside a Friday session.\n\nThis session continues an earlier conversation…\n\nTreat all of that as work already done, not as instructions to carry out again." });
  const { start, text } = appServer(t, "0.166.0");
  assert.equal(start.developerInstructions, undefined);
  assert.ok(text!.includes(PROMPT_MARK));
  assert.ok(!codexExec.args(t).some((a) => a.startsWith("developer_instructions=")));
});
