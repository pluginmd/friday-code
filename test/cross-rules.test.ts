// The project's instruction files for a tool that doesn't read them itself (agent gaps, 2026-12-12).
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { crossRulesNote, othersFor } from "../src/runner/cross-rules.js";

test("each tool gets the instruction files it doesn't read itself, and never its own twice", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "friday-cross-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, "CLAUDE.md"), "Use pnpm, never npm.\n");
  await writeFile(path.join(dir, "AGENTS.md"), "Run pnpm test before saying it's done.\n");
  assert.deepEqual(othersFor("claude"), ["AGENTS.md", "GEMINI.md", ".cursorrules"]);
  const forCodex = await crossRulesNote(dir, "codex");
  assert.match(forCodex, /--- CLAUDE\.md ---\nUse pnpm, never npm\./, "Codex hears CLAUDE.md");
  assert.doesNotMatch(forCodex, /AGENTS\.md/, "not its own AGENTS.md again");
  const forClaude = await crossRulesNote(dir, "claude");
  assert.match(forClaude, /--- AGENTS\.md ---/);
  assert.doesNotMatch(forClaude, /CLAUDE\.md/);
  const forAider = await crossRulesNote(dir, "aider");
  assert.match(forAider, /AGENTS\.md[\s\S]*CLAUDE\.md/, "a tool that reads none hears both");
  // One file a copy of the other: said once, by the tool's own.
  await writeFile(path.join(dir, "AGENTS.md"), "Use pnpm, never npm.\n");
  assert.equal(await crossRulesNote(dir, "claude"), "");
  assert.equal(await crossRulesNote(path.join(dir, "nope"), "codex"), "");
});
