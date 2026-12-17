import assert from "node:assert/strict";
import test from "node:test";
import { claudeWindow, modelWindow, toolWindow } from "../src/tool-window.js";

/** The window the context ring reads against before a tool says its own (Arun, 2026-12-16: a 1M model was shown as 200k). */

test("Claude Code's current models are 1M, an older one 200k unless started with [1m]", () => {
  for (const m of ["", "default", "auto", "opus", "sonnet", "fable", "opus[1m]", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2", "claude-mythos-5-2", "claude-opus-5-5-20261101"]) assert.equal(toolWindow("claude", m), 1_000_000, m);
  for (const m of ["claude-sonnet-4-5", "claude-opus-4-1-20250805", "claude-3-5-sonnet-20241022", "claude-3-opus", "claude-instant-1.2", "anthropic/claude-sonnet-4.5"]) assert.equal(claudeWindow(m), 200_000, m);
  assert.equal(claudeWindow("claude-sonnet-4-5[1m]"), 1_000_000, "the long window asked for");
  // The model menu's table wins where it lists a model (model-meta.ts), so the menu and the ring agree.
  assert.equal(claudeWindow("claude-opus-4-8"), 1_000_000, "listed at 1M though older");
  assert.equal(claudeWindow("claude-sonnet-4-6"), 200_000);
  assert.equal(claudeWindow("haiku"), 200_000);
});

test("other tools and Friday's own models by family", () => {
  assert.equal(toolWindow("codex", "gpt-5.5"), 400_000);
  assert.equal(toolWindow("gemini", ""), 1_000_000);
  assert.equal(toolWindow(undefined, "anthropic/claude-opus-5-5"), 1_000_000);
  assert.equal(modelWindow("anthropic/claude-3.5-sonnet"), 200_000);
  assert.equal(modelWindow("openai/gpt-5.5"), 400_000);
  assert.equal(modelWindow("meta/llama-4"), 128_000);
});
