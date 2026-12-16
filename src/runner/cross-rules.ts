/**
 * The project's own instruction files, for a coding tool that doesn't read them itself (agent gaps, 2026-12-12): a team's rules
 * in CLAUDE.md held when the work moves to Codex on a usage limit, AGENTS.md held for Claude Code, either for Gemini or Aider.
 * Each tool's own file is left to it (it reads that itself, and the same words twice is noise).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cursorRuleText, rulesBlock } from "../project-rules.js";

/** The instruction files there can be, in the order they are given. */
export const INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".cursorrules"] as const;

/** Which of them a tool reads by itself. Unlisted tools read none of them. */
const OWN: Partial<Record<string, readonly string[]>> = {
  claude: ["CLAUDE.md"],
  codex: ["AGENTS.md"],
  gemini: ["GEMINI.md"],
  cursor: ["AGENTS.md", ".cursorrules"],
  opencode: ["AGENTS.md", "CLAUDE.md"],
  amp: ["AGENTS.md"],
  copilot: ["AGENTS.md"],
  droid: ["AGENTS.md"],
  kilo: ["AGENTS.md"],
  qwen: ["AGENTS.md"],
};

/** The files `tool` doesn't read itself. */
export function othersFor(tool: string | undefined): string[] {
  const own = new Set(OWN[tool ?? ""] ?? []);
  return INSTRUCTION_FILES.filter((f) => !own.has(f));
}

/** The note: the other files' words, as rulesBlock gives them, under one line saying what they are. "" when there are none. */
export async function crossRulesNote(cwd: string | undefined, tool: string | undefined): Promise<string> {
  if (!cwd) return "";
  const files: { path: string; text: string }[] = [];
  const own = await Promise.all((OWN[tool ?? ""] ?? []).map((f) => readFile(path.join(cwd, f), "utf8").catch(() => "")));
  const ownText = new Set(own.map((t) => t.trim()).filter(Boolean));
  for (const f of othersFor(tool)) {
    const raw = await readFile(path.join(cwd, f), "utf8").catch(() => "");
    const text = f === ".cursorrules" ? cursorRuleText(raw) : raw;
    // The same words as a file it reads itself (one is often a copy of the other): said once, by it.
    if (text.trim() && !ownText.has(text.trim())) files.push({ path: f, text });
  }
  const block = rulesBlock(files);
  return block ? `This project's instructions for coding agents, from files your tool doesn't read by itself. Follow them as you would your own:\n\n${block}` : "";
}
