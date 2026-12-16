/**
 * What keeps a verdict honest (agent gaps, 2026-12-12): a test run cut down to a few tests is not the suite, a change that weakens
 * the checks is not proven by them passing, and type errors in files the agent never touched were there before it.
 */
import { receiptOf } from "./receipt.js";
import type { DiffFile } from "./types.js";

/**
 * Whether a test command runs only part of the suite: a test file or folder named, a name filter, a single test id. Then it proves
 * the part it ran, and Friday runs the project's whole command too.
 */
export function narrowTestRun(command: string): boolean {
  const c = command.replace(/\s+2>&1.*$|\s*\|.*$/, " ").trim();
  if (/(?:^|\s)(?:-t|--testNamePattern|--test-name-pattern|-k|--grep|-g|--filter|--only|-run|--run=?\S*|--match|-m)(?:\s|=)\S/.test(c)) return true;
  if (/\S+\.(?:test|spec|e2e)\.[cm]?[jt]sx?\b|\S+_test\.(?:go|py|rb)\b|\btest_\w+\.py\b|\S+_spec\.rb\b|::\w/.test(c)) return true;
  // `npm test -- src/cart` / `vitest run cart` / `jest cart`: a path or word after the runner.
  if (/\b(?:vitest(?:\s+run)?|jest|mocha|ava|tap|node\s+--test)\s+(?:--?\w[\w-]*(?:[ =]\S+)?\s+)*[\w./@-]+/.test(c) && !/\b(?:vitest|jest)(?:\s+run\b)?(?:\s+--\w[\w-]*)*\s*$/.test(c)) return true;
  if (/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b\s+--\s+[\w./@-]/.test(c)) return true;
  if (/\bpytest\b(?:\s+-\S+)*\s+[\w./-]+/.test(c) && !/\bpytest\s+(?:-\S+\s*)*$/.test(c)) return true;
  if (/\bgo\s+test\b/.test(c) && !/\.\/\.\.\./.test(c)) return true;
  if (/\bcargo\s+test\s+(?!--)[\w:]+/.test(c)) return true;
  return false;
}

/** The ways the change weakened the checks themselves, read off its diff (receipt.ts's own reads): a switched-off or deleted test, loosened assertions, a check made to pass whatever happens, a check script rewritten, a type or lint check silenced. */
export function weakenedChecks(files: readonly DiffFile[]): string[] {
  const { flags } = receiptOf({ calls: [], failed: () => null, files: [...files] });
  return flags.filter((f) => /^(?:Deleted the test file|Switched off a test|Loosened|Made a check pass|Changed how the project checks itself|Silenced a type or lint check)/.test(f.text)).map((f) => f.text);
}

/** The files a type checker's output names errors in (tsc's `a.ts(3,4): error` and `a.ts:3:4 - error`, mypy's and pyright's `a.py:3: error`). */
export function typeErrorFiles(output: string): string[] {
  const out = new Set<string>();
  for (const line of output.replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/)) {
    const m = /^\s*([^\s(:][^(:]*?\.[cm]?[jt]sx?|[^\s:][^:]*?\.pyi?)(?:\(\d+,\d+\)|:\d+(?::\d+)?)\s*(?:-\s*)?:?\s*error\b/.exec(line);
    if (m) out.add(m[1]!.replace(/\\/g, "/").replace(/^\.\//, ""));
  }
  return [...out];
}

/** Type errors there are, and none in a file this change touched: they were there before it, not its doing. */
export function typeErrorsElsewhere(output: string, changed: readonly string[]): boolean {
  const files = typeErrorFiles(output);
  if (!files.length) return false;
  const mine = new Set(changed.map((p) => p.replace(/\\/g, "/").replace(/^\.\//, "")));
  return !files.some((f) => mine.has(f) || [...mine].some((p) => f.endsWith(`/${p}`) || p.endsWith(`/${f}`)));
}

/** Code a type checker reads: a change to one is worth the project's type check. */
export const TYPED = /\.(?:[cm]?tsx?|py)$/;
