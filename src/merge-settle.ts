/**
 * Conflicts Friday settles by itself when it brings threads together (thread-combine.ts), kept pure so they are tested without a
 * repository: a size budget both sides raised, and import lines both sides only added. Anything else is the person's or the agent's.
 */

/** One conflict in a file, as git leaves it with merge.conflictStyle=diff3: ours (the landing so far), the base, theirs (the branch). */
export interface Hunk {
  ours: string[];
  base: string[] | null;
  theirs: string[];
}
/** A file with conflicts, as plain text around its hunks. */
export interface Conflicted {
  /** Text between hunks: parts.length === hunks.length + 1. */
  parts: string[][];
  hunks: Hunk[];
  /** The file's line ending. */
  eol: "\n" | "\r\n";
}

/** A file's text read into the text around its conflicts and the conflicts themselves; null when it has none or they don't parse. */
export function parseConflicts(text: string): Conflicted | null {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const parts: string[][] = [[]];
  const hunks: Hunk[] = [];
  let mode: "text" | "ours" | "base" | "theirs" = "text";
  let h: Hunk | null = null;
  for (const line of lines) {
    if (mode === "text" && line.startsWith("<<<<<<<")) {
      h = { ours: [], base: null, theirs: [] };
      mode = "ours";
    } else if (mode === "ours" && line.startsWith("|||||||")) {
      h!.base = [];
      mode = "base";
    } else if ((mode === "ours" || mode === "base") && line.startsWith("=======")) mode = "theirs";
    else if (mode === "theirs" && line.startsWith(">>>>>>>")) {
      hunks.push(h!);
      parts.push([]);
      mode = "text";
    } else if (mode === "text") parts[parts.length - 1]!.push(line);
    else if (mode === "ours") h!.ours.push(line);
    else if (mode === "base") h!.base!.push(line);
    else h!.theirs.push(line);
  }
  if (mode !== "text" || !hunks.length) return null;
  return { parts, hunks, eol };
}

/** The text back together, each hunk replaced by what settled it. */
export function joinSettled(c: Conflicted, settled: readonly string[][]): string {
  const out: string[] = [];
  c.parts.forEach((p, i) => {
    out.push(...p);
    if (i < settled.length) out.push(...settled[i]!);
  });
  return out.join(c.eol);
}

/** One side kept in every hunk, or both (what is already in first). */
export function keepSide(c: Conflicted, keep: "ours" | "theirs" | "both"): string {
  return joinSettled(c, c.hunks.map((h) => (keep === "ours" ? h.ours : keep === "theirs" ? h.theirs : [...h.ours, ...h.theirs])));
}

/** A hunk by what each side says, so the same clash met again in one Bring together is known. */
export const hunkKey = (h: Hunk): string => JSON.stringify([h.ours, h.theirs]);

/**
 * What a settled file holds where each hunk was, found by the text around the hunks; null when that text isn't there as it was (the
 * agent changed more than the hunks), so nothing is remembered from it.
 */
export function settledHunks(c: Conflicted, settled: string): string[][] | null {
  const ls = settled.split(/\r?\n/);
  const at = (i: number, part: readonly string[]) => part.every((l, k) => ls[i + k] === l);
  if (!at(0, c.parts[0]!)) return null;
  let p = c.parts[0]!.length;
  const out: string[][] = [];
  for (let i = 1; i < c.parts.length; i++) {
    const part = c.parts[i]!;
    const last = i === c.parts.length - 1;
    // Hunks side by side leave nothing between them to tell where one ends.
    if (!last && !part.length) return null;
    let q = last ? ls.length - part.length : -1;
    if (last) {
      if (q < p || !at(q, part)) return null;
    } else {
      for (let k = p; k + part.length <= ls.length; k++)
        if (at(k, part)) {
          q = k;
          break;
        }
      if (q < 0) return null;
    }
    out.push(ls.slice(p, q));
    p = q + part.length;
  }
  return out;
}

/**
 * The clash as an agent is shown it: each conflict with a few lines around it, numbered as in the file, not the whole file
 * (Arun, 2026-12-16: four settles of one 400-line file filled the agent's context until it compacted after each).
 */
export function conflictExcerpt(text: string, around = 3, cap = 8000): string {
  const ls = text.split(/\r?\n/);
  const spans: [number, number][] = [];
  let start = -1;
  ls.forEach((l, i) => {
    if (start < 0 && /^<{7}( |$)/.test(l)) start = i;
    else if (start >= 0 && /^>{7}( |$)/.test(l)) {
      const from = Math.max(0, start - around);
      const to = Math.min(ls.length - 1, i + around);
      const prev = spans.at(-1);
      if (prev && from <= prev[1] + 1) prev[1] = to;
      else spans.push([from, to]);
      start = -1;
    }
  });
  const width = String(ls.length).length;
  const out = spans.map(([a, b]) => ls.slice(a, b + 1).map((l, k) => `${String(a + k + 1).padStart(width)}  ${l}`).join("\n")).join("\n   …\n");
  return out.length > cap ? `${out.slice(0, cap)}\n   … (more conflicts: read the file for the rest)` : out;
}

/** How a hunk was settled, for the step's line: "both raised the size budget", "both added imports". */
export type SettleWhy = "budget" | "imports";
export const SETTLE_WORDS: Record<SettleWhy | "lockfile", string> = { budget: "both raised the size budget", imports: "both added imports", lockfile: "the lockfile made again" };

const COMMENT = /^\s*(\/\/|\/\*|\*|#)/;
const BUDGET = /^(\s*)(?:export\s+)?(?:const|let|var)\s+([A-Z][A-Z0-9_]*)\s*=\s*(\d+(?:\.\d+)?)\s*;?\s*(\/\/.*)?$/;
const IMPORT = /^\s*import\s[^;]*\bfrom\s+["'][^"']+["'];?\s*$|^\s*import\s+["'][^"']+["'];?\s*$/;

/** A test file of the kind a size budget lives in (test/client-bundle.test.ts and the like). */
export const isTestFile = (path: string) => /(^|\/)(test|tests|__tests__|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(path);

/** The one budget constant a side of a hunk changes, with the comment lines it adds: null when it is anything else. */
function budgetSide(lines: readonly string[]): { comments: string[]; line: string; name: string; value: number; indent: string } | null {
  const consts = lines.filter((l) => l.trim() && !COMMENT.test(l));
  if (consts.length !== 1) return null;
  const m = BUDGET.exec(consts[0]!);
  if (!m) return null;
  return { comments: lines.filter((l) => l !== consts[0]), line: consts[0]!, name: m[2]!, value: Number(m[3]), indent: m[1]! };
}

/**
 * A hunk Friday settles by itself, or null when a person has to choose. Only two kinds, both where nothing can be lost:
 * - a size budget both sides raised (one `const NAME = 979;` each, the same name, in a test file): the larger of the two, with
 *   both sides' notes above it. The landing's own tests then say whether the build fits it; the page offers to raise it to the
 *   measured size if not (budgetFailures, raiseBudget).
 * - import lines both sides only added: every one of them, once.
 */
export function settleHunk(h: Hunk, path: string): { lines: string[]; why: SettleWhy } | null {
  const base = h.base ?? [];
  if (isTestFile(path)) {
    const o = budgetSide(h.ours);
    const t = budgetSide(h.theirs);
    const b = h.base ? budgetSide(base) : null;
    if (o && t && o.name === t.name && (!h.base || (b && b.name === o.name))) {
      const keep = o.value >= t.value ? o : t;
      // Both sides' notes, each once (a note the base had is on both sides, so it stays once too).
      const notes = [...o.comments, ...t.comments.filter((c) => !o.comments.includes(c))];
      return { lines: [...notes, keep.line], why: "budget" };
    }
  }
  // Imports: both sides kept every line the base had and added only imports.
  const added = (side: string[]) => side.filter((l) => !base.includes(l));
  const keepsBase = (side: string[]) => base.every((l) => side.includes(l));
  const onlyImports = (ls: string[]) => ls.length > 0 && ls.every((l) => IMPORT.test(l) || !l.trim());
  if (keepsBase(h.ours) && keepsBase(h.theirs) && onlyImports([...added(h.ours), ...added(h.theirs)].filter((l) => l.trim()))) {
    const lines: string[] = [];
    for (const l of [...h.ours, ...added(h.theirs)]) if (!l.trim() || !lines.includes(l)) lines.push(l);
    return { lines, why: "imports" };
  }
  return null;
}

/** A file's conflicts settled by Friday, every one of them, or null (and the file is the person's to settle). */
export function settleFile(text: string, path: string): { text: string; why: SettleWhy[]; shown: { minus: string[]; plus: string[] } } | null {
  const c = parseConflicts(text);
  if (!c) return null;
  const settled: string[][] = [];
  const why: SettleWhy[] = [];
  const minus: string[] = [];
  const plus: string[] = [];
  for (const h of c.hunks) {
    const s = settleHunk(h, path);
    if (!s) return null;
    settled.push(s.lines);
    why.push(s.why);
    // What the step shows: for a budget, the two numbers and the one kept; for imports, the lines added.
    if (s.why === "budget") {
      minus.push(...[h.ours, h.theirs].map((side) => budgetSide(side)!.line.trim()));
      plus.push(s.lines[s.lines.length - 1]!.trim());
    } else plus.push(...s.lines.filter((l) => l.trim() && !h.ours.includes(l)).map((l) => l.trim()));
  }
  return { text: joinSettled(c, settled), why: [...new Set(why)], shown: { minus, plus } };
}

// ── Size budgets ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "0:08", "4:51", "1:02:10": a step's time as the mock reads it. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
