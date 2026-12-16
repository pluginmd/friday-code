/**
 * Threads an agent runs for the person, and their work brought together as one commit (Arun, 2026-12-12: "i need a better agentic
 * ability for thread management ... make it dynamic in the threads when merging all of the work into one commit ... give as much
 * like visual and confirmation stuff to the user so they are not lost"; mock thread-mock 9958d3a1a, approved "ok").
 *
 * What is pure lives here: a split as proposed, the combine's steps as the card reads them, the commit message, and a conflict
 * said in the card's few lines. The work is thread-combine.ts's; the card is client/ThreadSplit.tsx.
 */

/** One thread of a split: its name, its task as its agent is told it, and what it does in a few words for the card. */
export interface SplitThread {
  title: string;
  task: string;
  does: string;
  /** The titles of the threads in its split it waits on (spec 31 section 4, Plan): it starts once they are done. */
  after?: string[];
  /** The files or folders it owns: it is told them, and the others' (section 5, Conflicts). */
  owns?: string[];
  /**
   * What it runs on, when the person named it (thread-run.ts; Arun, 2026-12-14: "open up threads with certain models and accounts based
   * on the prompt"): words as written ("codex", "astra 6.3", "work"), checked when it starts. Absent: the parent's own.
   */
  tool?: string;
  model?: string;
  account?: string;
}

export const MAX_SPLIT = 4;

/** A split as an agent asked for it, cleaned: one to MAX_SPLIT threads, each with a name and a task. Null when none is usable. */
export function cleanSplit(raw: unknown): SplitThread[] | null {
  if (!Array.isArray(raw)) return null;
  const out: SplitThread[] = [];
  for (const r of raw) {
    if (out.length >= MAX_SPLIT) break;
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const title = typeof o.title === "string" ? o.title.replace(/\s+/g, " ").trim().slice(0, 80) : "";
    const task = typeof o.task === "string" ? o.task.trim().slice(0, 8000) : "";
    if (!title || !task) continue;
    const said = typeof o.does === "string" ? o.does.replace(/\s+/g, " ").trim() : "";
    const list = (v: unknown, n: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.replace(/\s+/g, " ").trim().slice(0, n)).filter(Boolean).slice(0, 12) : []);
    const after = list(o.after, 80);
    const owns = list(o.owns, 200);
    const word = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
    const tool = word(o.tool, 40).toLowerCase();
    const model = word(o.model, 60);
    const account = word(o.account, 60);
    out.push({ title, task, does: (said || firstSentence(task)).slice(0, 120), ...(after.length ? { after } : {}), ...(owns.length ? { owns } : {}), ...(tool ? { tool } : {}), ...(model ? { model } : {}), ...(account ? { account } : {}) });
  }
  // A wait on a thread that isn't in the split, or on itself, is dropped; so is a loop (each waits on the other): they'd never start.
  const titles = new Set(out.map((t) => t.title));
  for (const t of out) if (t.after) t.after = t.after.filter((a) => a !== t.title && titles.has(a));
  for (const t of out) if (t.after?.length && waitsOn(out, t.title, t.title, new Set())) delete t.after;
  for (const t of out) if (t.after && !t.after.length) delete t.after;
  return out.length ? out : null;
}

/** Whether `from` waits, through the others, on `target`: a loop. */
function waitsOn(all: readonly SplitThread[], from: string, target: string, seen: Set<string>): boolean {
  for (const a of all.find((t) => t.title === from)?.after ?? []) {
    if (a === target) return true;
    if (seen.has(a)) continue;
    seen.add(a);
    if (waitsOn(all, a, target, seen)) return true;
  }
  return false;
}

const firstSentence = (s: string) => (s.replace(/\s+/g, " ").trim().match(/^.*?[.!?](\s|$)/)?.[0] ?? s).trim().replace(/[.!?]$/, "");

/** A step of bringing threads together, as the card lists it. */
export type StepMark = "wait" | "run" | "done" | "fail" | "ask" | "skip";
export interface CombineStep {
  kind: "merge" | "checks" | "review" | "commit";
  mark: StepMark;
  /** merge: the thread merged. */
  thread?: { sid: string; title: string; branch: string };
  files?: number;
  add?: number;
  del?: number;
  /** The words at the row's right: "Conflict in cart.js · fixing", "48 tests · 1m 12s", "Waiting on you". */
  note?: string;
}

/** A conflict, in the card's few lines: where, why in one sentence, and each side's lines with the thread it came from. */
export interface CombineConflict {
  file: string;
  line: number;
  why: string;
  lines: { sign: "-" | "+"; text: string; from: string }[];
  settled: boolean;
  /** While it waits: how many places clash (0: not by side, the agent writes the file), and each side's thread, for the card over the box (Arun, 2026-12-16). */
  places?: number;
  ours?: string;
  theirs?: string;
}

export type CombineState = "picking" | "merging" | "settling" | "checking" | "failed" | "ready" | "committing" | "done" | "stopped" | "undone" | "error" | /** None of the threads changed a file: nothing merged, checked or committed. */ "empty";

/** The combine as the card shows it, kept as a split.combine event each time it changes. */
export interface CombineView {
  id: string;
  /** picking: the threads to tick, the card asks the person (bring_together); the others: the combine under way. */
  /** The split whose threads these are, when there was one. */
  split?: string;
  state: CombineState;
  steps: CombineStep[];
  conflicts: CombineConflict[];
  /** The commit's message, as it will be, or as the person edited it. */
  message: string;
  /** The branch it lands on: the opener's own. */
  branch: string;
  sha?: string;
  prUrl?: string;
  /** Opened by Ship when green: Friday sees its checks through, and merging it stays the person's (Arun, 2026-12-16). */
  shipping?: true;
  /** Files a thread left that look like keys or environment files, kept out of the commit: "Cart: .env". */
  skipped?: string[];
  /** What went wrong, in a sentence (error, failed). */
  error?: string;
  /** The checks' last lines, when they failed. */
  out?: string;
  files?: number;
}

/** The commit's message: the opener's title, then one line per thread, each with what it did. */
export function commitMessage(title: string, threads: readonly { title: string; does?: string }[]): string {
  // A session's title is its first ask, cut short with "…": its first clause, whole, reads as a commit's subject.
  const said = title.replace(/\s+/g, " ").replace(/…$/, "").trim();
  const clause = said.split(/: |\. /)[0]!.trim();
  const head = (clause.length >= 12 ? clause : said).slice(0, 72) || "Bring threads together";
  const lines = threads.map((t) => `- ${t.title}${t.does ? `: ${lowerFirst(t.does)}` : ""}`);
  return `${head}\n\n${lines.join("\n")}\n`;
}
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);

/** git diff --numstat, summed: files, lines added, lines taken out. */
export function numstat(out: string): { files: number; add: number; del: number } {
  let files = 0;
  let add = 0;
  let del = 0;
  for (const l of out.split("\n")) {
    const m = l.match(/^(\d+|-)\t(\d+|-)\t/);
    if (!m) continue;
    files++;
    add += m[1] === "-" ? 0 : Number(m[1]);
    del += m[2] === "-" ? 0 : Number(m[2]);
  }
  return { files, add, del };
}

export const hasMarkers = (text: string) => /^(<{7}|>{7})( |$)/m.test(text) || /^={7}$/m.test(text);

/** The first conflict in a file git left markers in: the line it starts at (1-based, as the file will read), and each side's lines. */
export function firstConflict(text: string): { line: number; ours: string[]; theirs: string[]; before?: string; after?: string } | null {
  const ls = text.split("\n");
  const start = ls.findIndex((l) => /^<{7}( |$)/.test(l));
  if (start < 0) return null;
  const mid = ls.findIndex((l, i) => i > start && /^={7}$/.test(l));
  const base = ls.findIndex((l, i) => i > start && i < (mid < 0 ? ls.length : mid) && /^\|{7}( |$)/.test(l));
  const end = ls.findIndex((l, i) => i > mid && /^>{7}( |$)/.test(l));
  if (mid < 0 || end < 0) return null;
  return {
    line: start + 1,
    ours: ls.slice(start + 1, base >= 0 ? base : mid),
    theirs: ls.slice(mid + 1, end),
    ...(start > 0 ? { before: ls[start - 1] } : {}),
    ...(end + 1 < ls.length ? { after: ls[end + 1] } : {}),
  };
}

/** The lines a settled file has where the first conflict was: between the line before it and the line after it. */
export function settledLines(settled: string, c: { before?: string; after?: string; line: number }): string[] {
  const ls = settled.split("\n");
  const from = c.before !== undefined ? ls.indexOf(c.before, Math.max(0, c.line - 6)) : -1;
  const start = from >= 0 ? from + 1 : c.before === undefined ? 0 : -1;
  if (start < 0) return [];
  const to = c.after !== undefined ? ls.indexOf(c.after, start) : ls.length;
  return to < 0 ? [] : ls.slice(start, to);
}

/** A conflict in the card's lines: each side's (three at most) by the thread it came from, then what it became, from both. */
export function conflictLines(c: { ours: string[]; theirs: string[] }, settled: readonly string[], oursFrom: string, theirsFrom: string): CombineConflict["lines"] {
  const cap = (xs: readonly string[]) => xs.filter((x) => x.trim()).slice(0, 3);
  return [
    ...cap(c.ours).map((text) => ({ sign: "-" as const, text, from: oursFrom })),
    ...cap(c.theirs).map((text) => ({ sign: "-" as const, text, from: theirsFrom })),
    ...cap(settled).map((text) => ({ sign: "+" as const, text, from: "Both" })),
  ];
}

/** A conflicted file with git's labels said as the threads': HEAD as what is already in, the branch as the thread being merged. */
export function relabel(text: string, ours: string, theirs: string): string {
  return text.replace(/^<{7} .*$/gm, `<<<<<<< ${ours}`).replace(/^>{7} .*$/gm, `>>>>>>> ${theirs}`);
}

/** How long, as a step's right-hand words have it: 48s, 1m 12s. */
export function took(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
