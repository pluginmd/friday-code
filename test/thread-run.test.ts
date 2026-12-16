// A linked thread's tool, model and account (src/thread-run.ts; Arun, 2026-12-14: "open up threads with certain models and accounts
// based on the prompt"): named as people say them, checked against this computer, the parent's own when nothing or nothing usable is.
import assert from "node:assert/strict";
import test from "node:test";
import { accountNamed, modelNamed, resolveRun, runWords, toolNamed, toolOfModel, type ToolHere } from "../src/thread-run.js";
import { cleanSplit } from "../src/thread-split.js";
import { ENGINE_MODEL_INFO } from "../src/types.js";

const here: ToolHere[] = [
  { tool: "claude", path: "/bin/claude", accounts: [{ id: "default", label: "Personal" }, { id: "a2", label: "Work" }] },
  { tool: "codex", path: "/bin/codex" },
  { tool: "cursor", path: null },
];
const parent = { tool: "claude" as const, model: "opus", account: { id: "a2", label: "Work" } };

test("models by what people call them", () => {
  assert.equal(modelNamed("codex", "astra 6.3")?.id, "gpt-6.3-astra");
  assert.equal(modelNamed("codex", "GPT-6.3 Astra")?.id, "gpt-6.3-astra");
  assert.equal(modelNamed("claude", "Opus 5.5")?.id, "opus");
  assert.equal(modelNamed("claude", "opus")?.id, "opus");
  assert.equal(modelNamed("claude", "sonnet 4.6")?.id, "claude-sonnet-4-6");
  assert.equal(modelNamed("claude", "gpt-6.3-astra"), null);
  assert.equal(modelNamed("claude", "mythos"), null, "a gated model is never picked from a prompt");
  assert.deepEqual(modelNamed("opencode", "kimi-k3"), { id: "kimi-k3", label: "kimi-k3" }, "a tool whose list is the account's takes the name");
  assert.deepEqual(modelNamed("cursor", "grok-5-fast"), { id: "grok-5-fast", label: "grok-5-fast" }, "a tool that lists its own models: an exact id from its live list");
  assert.equal(modelNamed("cursor", "a model with spaces nobody has"), null, "words that match nothing are still refused");
  assert.equal(toolOfModel("astra 6.3"), "codex");
  assert.equal(toolOfModel("Opus 5.5"), "claude");
  assert.equal(toolOfModel("smart"), null);
  assert.equal(toolNamed("Claude Code"), "claude");
  assert.equal(toolNamed("CODEX"), "codex");
  assert.equal(accountNamed(here[0]!.accounts, "work")?.id, "a2");
  assert.equal(accountNamed(here[0]!.accounts, "school"), null);
});

test("nothing asked: the parent's tool, model and account", () => {
  assert.deepEqual(resolveRun({}, parent, here), { tool: "claude", model: "opus", account: { id: "a2", label: "Work" } });
});

test("asked for and here: it runs on them; another tool drops the parent's model and account", () => {
  assert.deepEqual(resolveRun({ model: "astra 6.3" }, parent, here), { tool: "codex", model: "gpt-6.3-astra" });
  assert.deepEqual(resolveRun({ tool: "claude", model: "sonnet", account: "personal" }, parent, here), { tool: "claude", model: "sonnet", account: { id: "default", label: "Personal" } });
});

test("what can't be had falls back to the parent's, said in one line; the start never fails", () => {
  const r = resolveRun({ tool: "cursor", model: "auto" }, parent, here);
  assert.equal(r.tool, "claude");
  assert.match(r.note!, /^Cursor isn't on this computer/);
  assert.match(r.note!, /runs on Claude Code · Opus 5\.5 · Work\.$/);
  assert.match(resolveRun({ tool: "cursor" }, { tool: "claude", model: "opus", account: { id: "default", label: "Main" } }, here).note!, /runs on Claude Code · Opus 5\.5\.$/, "its only or default account isn't named");
  const m = resolveRun({ tool: "claude", model: "gpt-9" }, parent, here);
  assert.deepEqual([m.tool, m.model], ["claude", "opus"]);
  assert.match(m.note!, /Claude Code has no model called “gpt-9”/);
  const a = resolveRun({ account: "school" }, parent, here);
  assert.deepEqual(a.account, { id: "a2", label: "Work" });
  assert.match(a.note!, /no account called “school” here/);
  assert.match(resolveRun({ tool: "vim" }, parent, here).note!, /no coding tool called “vim”/);
});

test("this computer unknown: a named tool is trusted, an account isn't guessed", () => {
  assert.equal(resolveRun({ tool: "codex" }, parent, null).tool, "codex");
  const r = resolveRun({ account: "work" }, parent, null);
  assert.deepEqual(r.account, parent.account);
  assert.ok(r.note);
});

test("a tool whose look ran out of time is trusted as named, not said to be missing", () => {
  // The tools look for one tool timed out (tool-probe.ts): its row comes back unknown, with no path. Read as missing, a linked
  // thread asked for Antigravity started on the parent's Claude Code instead (friday.log, 2026-12-16 06:02, every tool at once).
  const slow: ToolHere[] = [{ tool: "antigravity", path: null, unknown: true }];
  const r = resolveRun({ tool: "antigravity", model: "gemini-3.5-pro" }, parent, slow);
  assert.equal(r.tool, "antigravity");
  assert.equal(r.model, "gemini-3.5-pro");
  assert.equal(r.note, undefined);
  // Its accounts weren't said either: not "has no account called … here".
  const a = resolveRun({ tool: "antigravity", account: "work" }, parent, slow);
  assert.match(a.note!, /didn't say which Antigravity CLI accounts it has/);
  // Looked at and not found is still missing.
  assert.equal(resolveRun({ tool: "cursor" }, parent, here).tool, "claude");
});

test("a gated model (Mythos 5.2) is had only where this computer's check opened it", { skip: !ENGINE_MODEL_INFO.claude.some((m) => m.gate) }, () => {
  // Session 1d39a7e5, 2026-12-16 03:42: "Mythos 5.2" on team 1 and team 3 ran on Opus, "Claude Code has no model called …",
  // with mythos-access.json saying yes: a gated model was never named.
  const closed = resolveRun({ model: "Mythos 5.2" }, parent, here);
  assert.equal(closed.model, "opus");
  assert.match(closed.note!, /no model called “Mythos 5\.2”/);
  const open = resolveRun({ model: "Mythos 5.2", account: "work" }, parent, here, (g) => g === "mythos");
  assert.deepEqual([open.tool, open.model, open.account?.id, open.note], ["claude", "claude-mythos-5-2", "a2", undefined]);
  assert.equal(resolveRun({ model: "claude-mythos-5-2" }, parent, here, (g) => g === "mythos").model, "claude-mythos-5-2");
});

test("a split keeps each thread's tool, model and account as asked", () => {
  const s = cleanSplit([{ title: "Server", task: "Speed up the gateway.", tool: "codex", model: "astra 6.3" }, { title: "UI", task: "Fix the chat.", model: "Opus 5.5", account: "work" }, { title: "Docs", task: "Write it up." }])!;
  assert.deepEqual([s[0]!.tool, s[0]!.model, s[0]!.account], ["codex", "astra 6.3", undefined]);
  assert.deepEqual([s[1]!.tool, s[1]!.model, s[1]!.account], [undefined, "Opus 5.5", "work"]);
  assert.equal(s[2]!.model, undefined);
  assert.equal(runWords("codex", "gpt-6.3-astra", "Work"), "Codex · GPT-6.3 Astra · Work");
});
