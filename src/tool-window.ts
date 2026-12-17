/**
 * A model's context window when its tool hasn't said yet (the ring beside the box, client/gauge.tsx). What a tool reports at the
 * end of a turn (agent.usage `window`, runner/adapters.ts) always wins over this.
 *
 * Claude Code runs the 5 family, whose window is 1M, and reports 1M for every Claude lane on record. Read as 200k, a lane was shown
 * full at a fifth of its room (Arun, 2026-12-16: "context is always being compacted"). Only an older model is 200k, unless it was
 * started with the long window ("[1m]").
 */
import { modelMeta } from "./model-meta.js";

export const LONG_WINDOW = 1_000_000;
export const SHORT_CLAUDE_WINDOW = 200_000;

/** Claude models before the 5 family, by id ("claude-3-5-sonnet-…", "claude-sonnet-4-5", "anthropic/claude-opus-4.1"). */
const OLDER_CLAUDE = /claude-(?:instant|[1-4](?:[-.]|$))|claude-(?:opus|sonnet|haiku)-[1-4](?:[-.]|$)/;

/** "1M", "400k" as the model menu's table says them (model-meta.ts); 0 when it doesn't. */
const tokensOf = (ctx: string): number => {
  const m = /^(\d+(?:\.\d+)?)([km])$/i.exec(ctx.trim());
  return m ? Math.round(Number(m[1]) * (m[2]!.toLowerCase() === "m" ? 1_000_000 : 1000)) : 0;
};

/**
 * A Claude model's window: the model menu's table when it lists the model, else 1M unless an older one without "[1m]". An alias
 * the table doesn't list ("default", "") is today's model, so 1M.
 */
export function claudeWindow(model: string): number {
  const m = model.toLowerCase();
  if (m.includes("[1m]")) return LONG_WINDOW;
  const listed = tokensOf(modelMeta(m.replace(/^anthropic\//, "")).ctx);
  if (listed) return listed;
  return OLDER_CLAUDE.test(m) ? SHORT_CLAUDE_WINDOW : LONG_WINDOW;
}

/** Any model by name, by its family: windows by vendor, not an exact table. */
export function modelWindow(model: string): number {
  if (/gemini/.test(model)) return 1_000_000;
  if (/gpt-[5-9]/.test(model)) return 400_000;
  if (/claude/.test(model)) return claudeWindow(model);
  return 128_000;
}

/** A coding tool's window: Claude Code's by its model, Codex's GPT-5 and Gemini CLI's by theirs, the rest by model name. */
export function toolWindow(tool: string | undefined, model: string): number {
  if (tool === "claude") return claudeWindow(model);
  if (tool === "codex") return 400_000;
  if (tool === "gemini") return 1_000_000;
  return modelWindow(model);
}
