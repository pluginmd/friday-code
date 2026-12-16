import { capBack } from "./orchestration.js";
import type { TaskState } from "./orchestration.js";
import type { SplitThread } from "./thread-split.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";

/**
 * Spec 31 phase 3: linked threads as a group, with a Captain role (Arun, 2026-12-14: "make me proud and go all out"; "keep it one
 * agent per thread"). A group is a parent thread and the threads started from it: each its own copy, its own one agent. The parent's
 * driver plans the split and is woken when a child ends; Friday's watcher (group-run.ts) does the watching with no model calls.
 * "Captain" is only the name of that role, on the group strip's menu: no page, no face, no settings.
 *
 * What is pure lives here, so every rule is a test (test/groups.test.ts): the group read from the parent's log, the task list with
 * its dependencies, which waiting task may start, the budget and its pause at 80%, what the watcher raises and when, the escalation
 * ladder, the merge order and the end check's rows.
 *
 * Seams for spec 32 (workspaces): a task's thread is opened through one call (GroupDeps.open in group-run.ts) given the task and
 * the parent; where it runs (a worktree today, another machine or kind of workspace later) is that call's to choose.
 */

// ── The group, read from the parent's log ───────────────────────────────────────────────────────────────────────────────────────

/** What the watcher saw, one line each in the parent's log (group.watch): never posted in the chat; the strip and the end check read them. */
export type WatchKind = "finished" | "failed" | "blocked" | "cut" | "quiet" | "stuck" | "crossover" | "settle" | "retried" | "woke" | "replaced" | "claim";

/** One task of the group: a thread of a split, or a linked thread opened on its own (a second agent, an old lane moved out). */
export interface GroupTask {
  /** The split it is one of; "" for a linked thread opened on its own. */
  split: string;
  title: string;
  does: string;
  task: string;
  after: string[];
  owns: string[];
  /** Its thread, once started; earlier ones it replaced (Try another tool) in `replaced`. */
  sid?: string;
  invite?: string;
  tool?: string;
  /** What the split asked it to run on (thread-run.ts), as written: checked when it starts. */
  ask?: { tool?: string; model?: string; account?: string };
  startedAt?: number;
  replaced?: string[];
  /** It works in the parent's own worktree (file claims keep it apart from the others there). */
  shared?: boolean;
}

export interface Escalation {
  id: string;
  kind: "failed" | "stuck" | "budget";
  sid?: string;
  title: string;
  what: string;
  tried?: string;
  /** For a stall, why: which two answers fit (stallActs). */
  why?: StallWhy;
  seq: number;
  /** When it was asked: the thread going on after this makes it moot (group-run.ts). */
  ts: number;
}

/**
 * A parent's linked threads in a few lines, for the tool taking the thread over after a switch (Arun, 2026-12-15: "think about the
 * logic for when a user wants to switch a tool in the parent thread"): which threads there are, where each last stood as this log
 * heard it, what is open, and whether they were brought together, so the new driver neither redoes their parts nor waits blind. ""
 * for a thread that never split.
 */
export function groupBrief(g: Group): string {
  if (!isGroup(g)) return "";
  const said: Partial<Record<WatchKind, string>> = { finished: "finished", failed: "failed its checks", blocked: "blocked", cut: "cut off", quiet: "quiet a while", stuck: "stuck", crossover: "touching another's files", settle: "waiting on a clash to be settled", retried: "sent back to carry on", woke: "handed back to this thread", replaced: "restarted on another tool", claim: "waiting on a file another holds" };
  const last = new Map<string, WatchKind>();
  for (const w of g.watched) if (said[w.kind]) last.set(w.sid, w.kind);
  const brought = new Set(g.ended?.rows.map((r) => r.sid) ?? []);
  const lines = g.tasks.map((t) => {
    const where = !t.sid ? (t.after.length ? `waits on ${t.after.join(", ")}` : "not started yet") : brought.has(t.sid) ? "brought together" : last.has(t.sid) ? said[last.get(t.sid)!]! : "working";
    return `- "${t.title}"${t.sid ? ` [id ${t.sid}]` : ""}${t.tool ? ` (${t.tool})` : ""}: ${where}${t.does ? `. Does: ${t.does.slice(0, 140)}` : ""}`;
  });
  const open = g.open.map((e) => `- ${e.title}: ${e.what.slice(0, 200)}`);
  return [
    `[Friday] This thread has linked threads working on parts of it. Don't do their parts here; Friday wakes you when they end and brings them together once they're done and the checks pass.`,
    lines.join("\n"),
    open.length ? `Waiting on this thread to decide:\n${open.join("\n")}` : "",
    g.ended ? "They were brought together already." : "",
  ].filter(Boolean).join("\n");
}

/** One thread's line in the end check: where it stands from the record, and the check that actually ran on its last turn, if any. */
export interface EndRow {
  sid: string;
  title: string;
  state: TaskState;
  check: { by: "agent" | "friday" | "none"; ok: boolean | null; command?: string; note: string };
  files: number;
}

export interface Group {
  tasks: GroupTask[];
  /** The budget in dollars, set on the first split; null for a group from before budgets. */
  budget: number | null;
  paused: { spent: number; budget: number; seq: number } | null;
  open: Escalation[];
  watched: { sid: string; kind: WatchKind; endSeq?: number; detail?: string; seq: number; ts: number }[];
  checked: { sid: string; endSeq: number; ok: boolean; command: string; note: string }[];
  ended: { seq: number; rows: EndRow[]; order: string[]; split?: string } | null;
}

/** The group this thread is the parent of, from its own log. Empty (no tasks) for a thread that never split. */
export function groupOf(events: readonly SessionEvent[]): Group {
  const g: Group = { tasks: [], budget: null, paused: null, open: [], watched: [], checked: [], ended: null };
  const proposed = new Map<string, SplitThread[]>();
  const esc = new Map<string, Escalation>();
  for (const e of events) {
    const b = e.body;
    switch (b.type) {
      case "split.proposed":
        proposed.set(b.id, b.threads);
        break;
      case "split.answered":
        if (b.answer !== "start") break;
        if (typeof b.budget === "number" && b.budget > 0) g.budget = b.budget;
        for (const t of b.threads ?? proposed.get(b.id) ?? []) g.tasks.push({ split: b.id, title: t.title, does: t.does, task: t.task, after: t.after ?? [], owns: t.owns ?? [], ...(b.shared ? { shared: true } : {}), ...(t.tool || t.model || t.account ? { ask: { ...(t.tool ? { tool: t.tool } : {}), ...(t.model ? { model: t.model } : {}), ...(t.account ? { account: t.account } : {}) } } : {}) });
        break;
      case "thread.started": {
        const at = b.split ? g.tasks.find((t) => t.split === b.split && t.title === b.title) : g.tasks.find((t) => t.sid === b.sid);
        if (at) {
          if (at.sid && at.sid !== b.sid) at.replaced = [...(at.replaced ?? []), at.sid];
          Object.assign(at, { sid: b.sid, invite: b.invite, tool: b.tool, startedAt: e.ts, ...(b.shared ? { shared: true } : {}) });
        } else g.tasks.push({ split: b.split ?? "", title: b.title, does: "", task: "", after: [], owns: [], sid: b.sid, invite: b.invite, tool: b.tool, startedAt: e.ts, ...(b.shared ? { shared: true } : {}) });
        break;
      }
      case "thread.unlinked":
        g.tasks = g.tasks.filter((t) => t.sid !== b.sid);
        break;
      case "thread.renamed": {
        // Its new name, and every wait on it ("After <name>") follows.
        const at = g.tasks.find((t) => t.sid === b.sid);
        if (!at || !b.title || at.title === b.title) break;
        for (const t of g.tasks) t.after = t.after.map((a) => (a === at.title ? b.title : a));
        at.title = b.title;
        break;
      }
      case "group.budget":
        g.budget = b.usd > 0 ? b.usd : null;
        break;
      case "group.paused":
        g.paused = { spent: b.spent, budget: b.budget, seq: e.seq };
        break;
      case "group.resumed":
        g.paused = null;
        break;
      case "group.watch":
        g.watched.push({ sid: b.sid, kind: b.kind, ...(b.endSeq !== undefined ? { endSeq: b.endSeq } : {}), ...(b.detail ? { detail: b.detail } : {}), seq: e.seq, ts: e.ts });
        break;
      case "group.escalated":
        esc.set(b.id, { id: b.id, kind: b.kind, ...(b.sid ? { sid: b.sid } : {}), title: b.title, what: b.what, ...(b.tried ? { tried: b.tried } : {}), ...(b.why ? { why: b.why } : {}), seq: e.seq, ts: e.ts });
        break;
      case "group.answered":
        esc.delete(b.id);
        break;
      case "group.checked":
        g.checked.push({ sid: b.sid, endSeq: b.endSeq, ok: b.ok, command: b.command, note: b.note });
        break;
      case "group.ended":
        g.ended = { seq: e.seq, rows: b.rows, order: b.order, ...(b.split ? { split: b.split } : {}) };
        break;
    }
  }
  g.open = [...esc.values()];
  return g;
}

/** Whether this thread leads a group: it started linked threads, or has a split started. */
export const isGroup = (g: Group): boolean => g.tasks.length > 0;

// ── What may start (the task list's dependencies, the 3-at-once rule, the budget) ────────────────────────────────────────────────

/** Linked threads per group, and running at once (spec 31 section 8). */
export const GROUP_MAX = 4;
// Four, a whole split at once (MAX_SPLIT): with three, a split's fourth thread waited for one of the others to end, the last of them
// running 5 s after Start rather than 1 (Arun, 2026-12-14: "make the thread setup faster").
export const RUNNING_MAX = 4;
/**
 * How many of a group's threads run at once on this computer (Arun, 2026-12-14: "why are threads being queued … smarter starting"):
 * a fixed four held a second split's threads back while the computer sat mostly idle. A thread mostly waits on its model, and its
 * heavy checks already queue machine-wide (check-queue.ts heavySlot), so the bound is memory: about 4 GB a thread (its tool, its copy,
 * a dev server), never fewer than a whole split (RUNNING_MAX), never more than the cores or twelve. 36 GB and 18 cores: nine.
 */
export function runningRoom(totalGb: number, cores: number): number {
  return Math.max(RUNNING_MAX, Math.min(12, cores, Math.floor(totalGb / 4)));
}
/** New starts pause at this share of the budget; running threads finish their turn (section 8, decision 8). */
export const PAUSE_AT = 0.8;

/** A task's thread is finished, as the record has it: done (said, or proven). */
export const finishedState = (s: TaskState | undefined): boolean => s === "done" || s === "done-unchecked";

/**
 * The waiting tasks that may start now: each thread it waits on (by title, in its split) finished, fewer than `max` running (the
 * server passes runningRoom for this computer), and the group not paused for its budget. In the split's own order.
 */
export function startable(g: Group, stateOf: (sid: string) => TaskState | undefined, max = RUNNING_MAX, ended?: (sid: string) => boolean): GroupTask[] {
  if (g.paused) return [];
  let room = max - runningCount(g, stateOf, ended);
  const out: GroupTask[] = [];
  for (const t of g.tasks) {
    if (t.sid || room <= 0) continue;
    const ready = t.after.every((a) => {
      const dep = g.tasks.find((x) => x.split === t.split && x.title === a);
      return !dep || (!!dep.sid && finishedState(stateOf(dep.sid)));
    });
    if (!ready) continue;
    out.push(t);
    room--;
  }
  return out;
}

/**
 * A group's threads running now: a turn going, or one just opened (idle before its first turn). One idle after a turn ended (it
 * ended on an open line, "want me to…?") runs nothing and holds no room: five such kept the last three queued for good (Arun,
 * 2026-12-14: "start the other threads get them out of queue"). `ended` says a thread has ended a turn; without it, idle counts.
 */
export const runningCount = (g: Group, stateOf: (sid: string) => TaskState | undefined, ended?: (sid: string) => boolean): number =>
  g.tasks.filter((t) => {
    if (!t.sid) return false;
    const s = stateOf(t.sid);
    return s === undefined || s === "running" || (s === "idle" && !ended?.(t.sid));
  }).length;

/** Where a task that hasn't started stands: waiting on the threads it names, or queued behind the ones running, or paused. */
export function waitingWord(g: Group, t: GroupTask, stateOf: (sid: string) => TaskState | undefined, max = RUNNING_MAX, ended?: (sid: string) => boolean): string {
  if (g.paused) return "Paused";
  const on = t.after.filter((a) => {
    const dep = g.tasks.find((x) => x.split === t.split && x.title === a);
    return dep && !(dep.sid && finishedState(stateOf(dep.sid)));
  });
  return on.length ? `After ${on.join(", ")}` : `Queued · ${Math.min(runningCount(g, stateOf, ended), max)} of ${max} running`;
}

/** The budget as it stands: the share spent, and whether new starts pause. No budget, no pause. */
export function budgetState(spent: number, budget: number | null): { share: number; pause: boolean } {
  if (!budget || budget <= 0) return { share: 0, pause: false };
  const share = spent / budget;
  return { share, pause: share >= PAUSE_AT };
}

/** Dollars as the strip says them: "$0.42", "$12", "<$0.01". */
export const usdWords = (n: number): string => (n <= 0 ? "$0" : n < 0.01 ? "<$0.01" : Number.isInteger(n) || n >= 10 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`);

/** The budgets offered on a first split: no silent default, the person picks one (decision 8). */
export const BUDGETS = [2, 5, 10, 25] as const;

// ── The watcher's rules (section 4, job 4), no model calls ──────────────────────────────────────────────────────────────────────

/** Quiet past this with no run: raised once. A run with no file change past NO_CHANGE_MS: raised once. */
export const QUIET_MS = 15 * 60_000;
export const NO_CHANGE_MS = 40 * 60_000;
/** Ends within this of each other wake the parent's driver once (section 3). */
export const WAKE_BATCH_MS = 15_000;

/** What the watcher knows of one child from its record. */
/** How long a thread whose turn ended asking something, or leaving work, is left before the person hears of it. */
export const ENDED_QUIET_MS = 60_000;

/**
 * Why a linked thread stands still, in words the person reads at a glance, with the two answers that fit (Arun, 2026-12-14: "fix this
 * logic and make it easier to understand"; "has been quiet for 16 minutes without finishing" said nothing of why or what to do).
 */
export type StallWhy = "asked" | "stopped" | "silent" | "slow";
/**
 * The line a thread's last message ends on, past the "Checks: …" line its brief asks for last: quoting that one said "stopped before it
 * was done. It said: "Checks: none run"" (2026-12-15, "Pi monitor", six times), and hid a question asked just above it.
 */
export function lastLine(said: string): string {
  const lines = said.trim().split(/\n+/).map((l) => l.trim()).filter(Boolean);
  return lines.findLast((l) => !/^\W*checks?\b[^:]*:/i.test(l)) ?? lines.at(-1) ?? "";
}
export function stallWords(why: StallWhy, title: string, mins: number, said: string): string {
  const line = lastLine(said).slice(0, 200);
  const quote = line ? ` "${line}"` : "";
  if (why === "asked") return `"${title}" asked something and is waiting for an answer:${quote || " open it to see."}`;
  if (why === "stopped") return `"${title}" stopped before it was done.${quote ? ` It said:${quote}` : ""}`;
  if (why === "slow") return `"${title}" has been working ${mins} min without changing a file.`;
  return `"${title}" hasn't done anything for ${mins} min.`;
}

/** The two answers to a stall, the likelier one last (the filled button): what each says and the choice it sends. */
export function stallActs(why: StallWhy | undefined): { label: string; choice: "decide" | "takeover" | "go" | "tool" }[] {
  if (why === "asked") return [{ label: "Let it decide", choice: "decide" }, { label: "Answer it", choice: "takeover" }];
  if (why === "stopped") return [{ label: "Open it", choice: "takeover" }, { label: "Keep it going", choice: "go" }];
  return [{ label: "Open it", choice: "takeover" }, { label: "Try another tool", choice: "tool" }];
}

export interface ChildFacts {
  sid: string;
  title: string;
  state: TaskState;
  /** Its latest run.ended, when there is one. */
  endSeq?: number;
  /** When anything last happened in it. */
  lastAt: number;
  /** When its running turn began, and when it last changed a file. */
  runAt?: number;
  changeAt?: number;
  /** The files its change set has now. */
  changed: string[];
}

export type WatchAct =
  | { kind: "finished" | "failed" | "blocked" | "cut"; endSeq: number }
  | { kind: "quiet" | "stuck"; since: number }
  | { kind: "crossover"; file: string; owner: string };

/** Whether `file` is one a task owns: the same path, under a folder it owns, or a match for a pattern with `*`. */
export function owned(file: string, owns: readonly string[]): boolean {
  const f = file.replace(/\\/g, "/").replace(/^\.\//, "");
  return owns.some((o) => {
    const p = o.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
    if (!p) return false;
    if (p.includes("*")) return new RegExp(`^${p.replace(/[.+?^${}()|[\]]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*")}$`).test(f);
    return f === p || f.startsWith(`${p}/`);
  });
}

/**
 * What the watcher raises for one child now: its end, once per end; quiet past QUIET_MS with no run, or a run with no file change
 * past NO_CHANGE_MS, once each since it last moved; a file it changed that another task owns, once per file. Never anything about a
 * finished task but its end (spec 31 job 7: never nudge a finished task).
 */
export function watchChild(c: ChildFacts, g: Group, now: number, t: { quiet?: number; noChange?: number } = {}): WatchAct[] {
  const out: WatchAct[] = [];
  const seen = g.watched.filter((w) => w.sid === c.sid);
  const END: Partial<Record<TaskState, "finished" | "failed" | "blocked" | "cut">> = { done: "finished", "done-unchecked": "finished", "failed-check": "failed", blocked: "blocked", cut: "cut" };
  const end = END[c.state];
  if (end && c.endSeq !== undefined && !seen.some((w) => w.endSeq === c.endSeq && (w.kind === end || (end === "finished" && w.kind === "failed")))) out.push({ kind: end, endSeq: c.endSeq });
  // A turn that ended asking something or leaving work is raised after a minute, not fifteen: waiting longer changes nothing (Arun,
  // 2026-12-14: "fix this logic and make it easier to understand").
  const quietMs = c.endSeq !== undefined ? Math.min(t.quiet ?? QUIET_MS, ENDED_QUIET_MS) : (t.quiet ?? QUIET_MS);
  // Nothing read of it (lastAt 0: its record gone or unreadable) is no stall: read as quiet since 1970, three threads brought together
  // hours before were raised as "hasn't done anything for 29956230 min" and their parent told to finish them (2026-12-15 22:30).
  if (c.state === "idle" && c.lastAt > 0 && now - c.lastAt > quietMs && !seen.some((w) => w.kind === "quiet" && w.ts >= c.lastAt)) out.push({ kind: "quiet", since: c.lastAt });
  const moved = c.changeAt ?? c.runAt ?? c.lastAt;
  if (c.state === "running" && now - moved > (t.noChange ?? NO_CHANGE_MS) && !seen.some((w) => w.kind === "stuck" && w.ts >= moved)) out.push({ kind: "stuck", since: moved });
  if (!finishedState(c.state) || end) {
    const me = g.tasks.find((x) => x.sid === c.sid);
    for (const other of g.tasks) {
      // Only what its own split's threads own: what each owns is declared per split, and a thread's brief names only those. Against
      // an earlier split's threads, long brought together, a follow-up thread was raised for eleven files at once (2026-12-15 22:43).
      if (other === me || !other.owns.length || (me && other.split !== me.split)) continue;
      for (const f of c.changed) if (owned(f, other.owns) && !(me && owned(f, me.owns)) && !seen.some((w) => w.kind === "crossover" && w.detail === f)) out.push({ kind: "crossover", file: f, owner: other.title });
    }
  }
  return out;
}

/**
 * The escalation ladder for a failed check, per task (section 5): its own driver retries once with the failure in front of it (Friday's
 * own check sends it back already when it ran the check: then that was the retry); the second failure wakes the parent's driver; the
 * third goes to the person, once.
 */
export function ladder(failures: number): "retry" | "parent" | "person" {
  return failures <= 1 ? "retry" : failures === 2 ? "parent" : "person";
}

// ── What the parent's driver and a child are told ───────────────────────────────────────────────────────────────────────────────

/** A child's task as its agent is told it: the task, what it owns and what the others own, and that Friday reports back for it. */
export function childBrief(t: Pick<SplitThread, "title" | "task" | "owns">, all: readonly Pick<SplitThread, "title" | "owns">[], parent: { title: string; asker: string; sid: string }, checks: readonly string[] = []): string {
  const others = all.filter((x) => x.title !== t.title && x.owns?.length).map((x) => `${x.title}: ${x.owns!.join(", ")}`);
  const owns = t.owns?.length ? `\n\nYou own: ${t.owns.join(", ")}.${others.length ? ` Other linked threads own: ${others.join("; ")}. If you must change one of their files, you may, but say so in your last message.` : ""}` : others.length ? `\n\nOther linked threads own: ${others.join("; ")}. Leave their files alone unless you must, and say so if you do.` : "";
  // "(Started by … from …)" is how the thread knows its parent (orchestration.ts linkedSids): kept word for word.
  // Its own proof (the checks research, 2026-12-14, recommendation 4: Paradev's "checks" envelope, Codex and Devin running the
  // project's commands in their own loop): the exact commands, and a line of what came of them, so Friday reruns only what it can't trust.
  // One big check, when the threads are brought together (Arun, 2026-12-15: "get rid of the checks we have in general after each turn and
  // only do one big check when we are bringing everything in"): a thread runs only the tests its change touches, never the whole suite,
  // so four threads don't run four suites at once (the load went past 100 on 2026-12-14).
  const prove = checks.length ? `\n\nBefore you finish, run only the tests your change touches${checks.some((c) => /tsc|typecheck/.test(c)) ? " and the type check" : ""}, after your last edit. Don't run the whole suite: it runs once, on everything together, when the threads are brought together. End your last message with one line per check: "Checks: <command> → passed" or "→ failed: <what failed>".` : "";
  return `${t.task}${owns}${prove}\n\n(Started by ${parent.asker} from "${parent.title}". You are one linked thread of it, in your own copy of the code; Friday tells it when you finish, so you needn't message it. Don't start threads of your own.)`;
}

/** What the parent's driver is told when children end, batched: one line each, their last words capped (F6). */
/**
 * Whether a batch of ends is worth a turn of the parent's agent. A thread finishing is said by its Update card, and the last one by the
 * End check card: waking the parent for them got "Noted." under a "Friday sent the agent a note" line, once per thread and once more at
 * the end (2026-12-14 review of p3-strip-working). It is woken when there is something for it to do: one stopped short or waits on a
 * question. A failed check climbs the ladder (its own hint ask), and a conflict while bringing them together asks it then.
 */
export function wakeNeeded(ends: readonly { state: TaskState; files?: number; said?: string }[], _left: number): boolean {
  return ends.some((e) => e.state === "blocked" || e.state === "cut" || isReport(e));
}

/**
 * A finished thread that changed no files and said something: an audit, a review, research. Its report goes to the parent's agent
 * whole, to act on (Arun, 2026-12-15: "Pass audit results to the driver whole"): cut at 1,500 characters, the parent's agent dug the
 * tables out of the thread's transcript instead.
 */
export const isReport = (e: { state: TaskState; files?: number; said?: string }): boolean => finishedState(e.state) && e.files === 0 && !!e.said?.trim();
/** How much of one report the parent's agent is given. */
export const REPORT_MAX = 20_000;

/**
 * `changes`: whether any of the group's threads has changes of its own to bring in. Friday brings them together itself since 2026-12-15;
 * "the person brings their work together from the end check" was said to a parent whose threads changed nothing (2026-12-16 01:05).
 */
export function wakeText(ends: readonly { title: string; state: TaskState; files: number; said: string; check: string }[], left: number, changes = true): string {
  const WORD: Partial<Record<TaskState, string>> = { done: "finished", "done-unchecked": "finished (nothing ran to check it)", "failed-check": "finished, but its checks failed", blocked: "is waiting on the person", cut: "stopped short" };
  const each = ends.map((e) => (isReport(e) ? `- "${e.title}" ${WORD[e.state] ?? "ended"} with a report and no file changes. Its report, whole:\n\n${capBack(e.said, REPORT_MAX)}\n` : `- "${e.title}" ${WORD[e.state] ?? "ended"}${e.files ? `, ${e.files} file${e.files === 1 ? "" : "s"}` : ""}${e.check ? `, ${e.check}` : ""}: ${capBack(e.said || "(it said nothing)", Math.floor(1500 / Math.max(1, ends.length)))}`)).join("\n");
  const rest = left ? `${left} other linked thread${left === 1 ? " is" : "s are"} still going; you're woken again when ${left === 1 ? "it ends" : "they end"}.` : changes ? "Every linked thread has ended: Friday brings their changes together into this thread and runs the checks once on the result." : "Every linked thread has ended. None changed a file, so there is nothing to bring together.";
  const act = ends.some(isReport) ? " Act on each report: what it found that is worth fixing becomes follow-up threads (start_session, one per area, with what to change and where), or say in one line why not." : "";
  return `[Friday] Linked thread${ends.length === 1 ? "" : "s"} ended:\n${each}\n\n${rest}${act} Don't redo their work or message them to check in. If one needs a hint, say it in one line for the person. End your turn with one short line.`;
}

/**
 * What failed on a thread's end, from whichever record failed it (orchestration.ts taskState's three): a check in Friday's verdict, a
 * repo check, or a claim the check contradicted, else the verdict's own why. Read from the verdict alone, a repo check's failure reached
 * the thread as "`its checks` failed" over an empty block, and it found nothing to fix (2026-12-15, "API leftovers (A1)").
 */
export function failureOf(events: readonly SessionEvent[], endSeq: number): { command: string; tail: string } {
  const at = events.filter((e) => e.seq > endSeq);
  const v = at.findLast((e) => e.body.type === "proof.verdict" && e.body.run === endSeq);
  const bad = v?.body.type === "proof.verdict" ? v.body.checks.find((c) => c.ran && !c.ok) : undefined;
  if (bad) return { command: bad.command, tail: bad.tail ?? "" };
  const repo = at.findLast((e) => e.body.type === "repo.checked" && e.body.run === endSeq && !e.body.ok && !e.body.timedOut);
  if (repo?.body.type === "repo.checked") return { command: repo.body.command, tail: repo.body.output ?? "" };
  const claim = at.findLast((e) => e.body.type === "claim.checked" && e.body.run === endSeq && e.body.verdict === "contradicted");
  if (claim?.body.type === "claim.checked") return { command: claim.body.command ?? `its ${claim.body.kind}`, tail: `You said: "${claim.body.claim}". Friday ran ${claim.body.command ? `\`${claim.body.command}\`` : "the check"} and it says otherwise.` };
  return { command: "its checks", tail: v?.body.type === "proof.verdict" ? (v.body.why ?? "") : "" };
}

/** What a child is told when Friday's own check of its "done" failed: the failure, once (escalation step 1). */
export function retryText(command: string, tail: string): string {
  return `[Friday] You said this was done, so Friday ran the project's checks on it: \`${command}\` failed.\n\n\`\`\`\n${tail.slice(-2500)}\n\`\`\`\n\nFix the first failure, run the checks again, and say where it stands. Don't skip or disable anything to get there.`;
}

/**
 * The crossovers the parent's driver must act on: a file one linked thread changed that another owns, which the owner has changed too,
 * while one of the two still works (so a word to it can still change what it does). A crossover alone is a quiet Friday line in the
 * parent's chat and a line in "How they worked it out": waking the parent for each one got a "Noted." in the chat every time (Arun,
 * 2026-12-14, the orch review's p3-end-check). Two finished threads that both changed it are settled when they're brought together.
 * Once per file.
 */
export interface Clash {
  file: string;
  /** The thread that crossed into the file, and the one that owns it. */
  by: { sid: string; title: string };
  owner: { sid: string; title: string };
  /** Of the two, the ones still working: who the parent can still tell. */
  working: string[];
  /** Neither owns it: the two simply changed the same file (overlaps). */
  overlap?: true;
}
export function clashes(g: Group, kids: (sid: string) => { state: TaskState; changed: readonly string[] } | undefined): Clash[] {
  const out: Clash[] = [];
  for (const w of g.watched) {
    if (w.kind !== "crossover" || !w.detail || g.watched.some((x) => x.kind === "settle" && x.detail === w.detail) || out.some((c) => c.file === w.detail)) continue;
    const by = g.tasks.find((t) => t.sid === w.sid);
    const owner = g.tasks.find((t) => t !== by && t.sid && (!by || t.split === by.split) && owned(w.detail!, t.owns));
    const a = by?.sid ? kids(by.sid) : undefined;
    const o = owner?.sid ? kids(owner.sid) : undefined;
    if (!by?.sid || !owner?.sid || !a || !o || !o.changed.some((f) => f === w.detail)) continue;
    const working = [a.state === "running" ? by.title : "", o.state === "running" ? owner.title : ""].filter(Boolean);
    if (working.length) out.push({ file: w.detail, by: { sid: by.sid, title: by.title }, owner: { sid: owner.sid, title: owner.title }, working });
  }
  return out;
}

/**
 * Two linked threads, each in its own copy, that both changed a file no task owns (an owned one is the crossover rule's, above): caught
 * as they work, not first as a conflict when they're brought together (Arun, 2026-12-15: "Flag two threads editing the same file, even
 * without declared ownership"). Once per file; `changed` is each thread's files relative to its own copy. Shared-worktree threads have
 * file claims instead.
 */
export function overlaps(g: Group, kids: (sid: string) => { state: TaskState; changed: readonly string[] } | undefined): Clash[] {
  const out: Clash[] = [];
  const seen = (f: string) => out.some((c) => c.file === f) || g.watched.some((w) => (w.kind === "settle" || w.kind === "crossover") && w.detail === f);
  const live = g.tasks.filter((t) => t.sid && !t.shared && kids(t.sid));
  for (const [i, a] of live.entries()) {
    const ka = kids(a.sid!)!;
    for (const b of live.slice(i + 1)) {
      const kb = kids(b.sid!)!;
      const theirs = new Set(kb.changed);
      for (const f of ka.changed) {
        if (!theirs.has(f) || seen(f) || g.tasks.some((t) => owned(f, t.owns))) continue;
        const working = [ka.state === "running" ? a.title : "", kb.state === "running" ? b.title : ""].filter(Boolean);
        out.push({ file: f, by: { sid: a.sid!, title: a.title }, owner: { sid: b.sid!, title: b.title }, working, overlap: true });
      }
    }
  }
  return out;
}

/** What the parent's driver is told about clashes, batched (one wake for those found within the batch). */
export function settleText(list: readonly Clash[]): string {
  const each = list.map((c) => `- ${c.file}: "${c.by.title}" [id ${c.by.sid}] and "${c.owner.title}" [id ${c.owner.sid}]${c.overlap ? "" : ", which owns it,"} both changed it. Still working: ${c.working.map((t) => `"${t}"`).join(" and ")}.`).join("\n");
  return `[Friday] Linked threads both changed the same file:\n${each}\n\nWork out how the two changes fit, and tell the thread still working what to keep with message_session (one message to it, then end your turn with one short line). Don't edit files yourself for this.`;
}

/** What the parent's driver is told when a child failed its checks twice (job 4); a crossover's text, for older logs' labels. */
export function parentAskText(kind: "failed" | "crossover", o: { title: string; detail: string; sid?: string }): string {
  const id = o.sid ? ` [id ${o.sid}]` : "";
  if (kind === "crossover") return `[Friday] Linked thread "${o.title}"${id} changed ${o.detail}. Tell the person in one line whether that will clash when the threads are brought together. Don't edit files yourself for this.`;
  return `[Friday] Linked thread "${o.title}"${id} failed its checks twice: ${o.detail}\n\nIf you can see why, send it one hint with message_session (one message, then end your turn); else say so in one line and the person decides.`;
}

// ── Merge order and the end check (jobs 5 and 6) ────────────────────────────────────────────────────────────────────────────────

/**
 * The order threads are brought together in: what others wait on first (the task list's `after`), then the smallest change first,
 * then as the split listed them.
 */
export function mergeOrder(items: readonly { sid: string; title: string; after: readonly string[]; size: number }[]): string[] {
  const left = items.map((x, i) => ({ ...x, i }));
  const out: string[] = [];
  const placed = new Set<string>();
  while (left.length) {
    const ready = left.filter((x) => x.after.every((a) => placed.has(a) || !items.some((y) => y.title === a)));
    const pick = (ready.length ? ready : left).sort((a, b) => a.size - b.size || a.i - b.i)[0]!;
    out.push(pick.sid);
    placed.add(pick.title);
    left.splice(left.indexOf(pick), 1);
  }
  return out;
}

/**
 * The check that actually ran on a child's last turn, from its record: Friday's verdict, a repo check, Friday's own group check, or
 * none. Nothing ran is never a pass.
 */
export function endCheckOf(events: readonly SessionEvent[], endSeq: number | undefined, own?: { ok: boolean; command: string; note: string }): EndRow["check"] {
  if (endSeq === undefined) return { by: "none", ok: null, note: "No turn ended yet" };
  const after = events.filter((e) => e.seq > endSeq && (e.lane ?? MAIN_LANE) === MAIN_LANE);
  const v = after.findLast((e) => e.body.type === "proof.verdict" && e.body.run === endSeq);
  if (v?.body.type === "proof.verdict" && v.body.phase !== "checking") {
    const ran = v.body.checks.filter((c) => c.ran);
    if (ran.length) {
      const bad = ran.find((c) => !c.ok);
      const by = ran.every((c) => c.by === "agent") ? "agent" : "friday";
      return { by, ok: !bad && v.body.phase === "verified", command: (bad ?? ran[0]!).command, note: bad ? `${bad.command} failed` : `${ran.map((c) => c.command).join(", ")} passed` };
    }
  }
  const repo = after.findLast((e) => e.body.type === "repo.checked" && e.body.run === endSeq && !e.body.timedOut);
  if (repo?.body.type === "repo.checked") return { by: "friday", ok: repo.body.ok, command: repo.body.command, note: `${repo.body.command} ${repo.body.ok ? "passed" : "failed"}` };
  if (own) return { by: "friday", ok: own.ok, command: own.command, note: own.note };
  // Not a failure: since 2026-12-15 the whole check runs once, on everything together, at Bring together.
  return { by: "none", ok: null, note: "Checked when brought together" };
}

/**
 * A row of the end check with nothing to bring in: it changed no files, and no check ran on it. Never merged (thread-combine.ts skips it,
 * group-run.ts toBring leaves it out), so never "checked when brought together" either.
 */
export const nothingIn = (r: Pick<EndRow, "files" | "check">): boolean => r.files === 0 && r.check.ok === null;

/** A row's check in words: what ran, or that it changed nothing; logs from before kept "Checked when brought together" for those too. */
export const rowNote = (r: Pick<EndRow, "files" | "check">): string => (nothingIn(r) ? "Changed no files" : r.check.note);

/** The end check in a line for the card's head: "3 threads · checks pass", "1 of 3 failed its checks", "2 checked, 1 when brought together". */
export function endWords(rows: readonly EndRow[]): { text: string; tone: "pass" | "fail" | "none" } {
  const failed = rows.filter((r) => r.check.ok === false).length;
  const empty = rows.filter(nothingIn).length;
  const none = rows.filter((r) => r.check.ok === null).length - empty;
  const checked = rows.length - none - empty;
  if (failed) return { text: `${failed} of ${rows.length} failed ${failed === 1 ? "its" : "their"} checks`, tone: "fail" };
  if (empty === rows.length) return { text: rows.length === 1 ? "It changed no files" : "None changed a file", tone: "none" };
  const nothing = empty ? `, ${empty} changed nothing` : "";
  if (!checked) return { text: `Checked once, when brought together${nothing}`, tone: "none" };
  if (none) return { text: `${checked} checked, ${none} when brought together${nothing}`, tone: "none" };
  return { text: `Checks pass${nothing}`, tone: "pass" };
}

/** Text of a thread's last words for the parent: its last agent message on the main lane. */
export function lastSaid(events: readonly SessionEvent[]): string {
  const m = events.findLast((e) => (e.lane ?? MAIN_LANE) === MAIN_LANE && e.body.type === "agent.message" && !!e.body.text.trim());
  return m?.body.type === "agent.message" ? m.body.text.trim() : "";
}

// ── Shared worktrees: file claims (Arun's go, 2026-12-14) ───────────────────────────────────────────────────────────────────────

/** How long a thread that went to edit another's uncommitted file is given before it is told: it may have only read it. */
export const CLAIM_WAIT_MS = 4000;

/** The files an edit step names, relative to the folder: Edit, Write, MultiEdit and the like, by their file path. */
export function editedPaths(calls: readonly { name: string; arguments?: unknown }[], root: string | readonly string[]): string[] {
  const out: string[] = [];
  for (const c of calls) {
    // As the log keeps them (projection.ts wrote): "edit" and "write", their arguments a JSON string.
    if (!/^(?:edit|multiedit|write|notebookedit|str_replace_based_edit_tool|write_file|edit_file|create_file)$/i.test(c.name)) continue;
    let a: Record<string, unknown> = {};
    try {
      a = (typeof c.arguments === "string" ? JSON.parse(c.arguments) : (c.arguments ?? {})) as Record<string, unknown>;
    } catch {
      continue;
    }
    const p = [a.file_path, a.path, a.filePath, a.notebook_path].find((x): x is string => typeof x === "string");
    if (p) out.push(relTo(root, p));
  }
  return [...new Set(out)];
}
/**
 * A path as it reads from the top of the worktree. `root` may be several spellings of one folder (the lane's cwd as given, and its
 * `root` with links resolved): a tool reports what its own working folder resolves to, so on a Mac a folder under /var came back as
 * /private/var/..., matched nothing, and no file claim was ever found (the escalate walk, 2026-12-14).
 */
export const relTo = (root: string | readonly string[], p: string): string => {
  const f = p.replace(/\\/g, "/");
  for (const one of typeof root === "string" ? [root] : root) {
    const r = one.replace(/\\/g, "/").replace(/\/+$/, "");
    if (r && f.startsWith(`${r}/`)) return f.slice(r.length + 1);
  }
  return f.replace(/^\.\//, "");
};

/** What a thread is told when it went to change a file another thread in its worktree has changed and not committed. */
export function claimText(file: string, other: string): string {
  return `[Friday] ${file} is being changed by the linked thread "${other}", and its change isn't committed yet. Wait for it, or work elsewhere: don't overwrite its change. If you need it changed, say so in one line for the person.`;
}
