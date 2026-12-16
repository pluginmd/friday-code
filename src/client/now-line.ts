import { checkingTitle, checkingWord, type CheckingNow } from "../checking-words.js";
import type { SessionEvent } from "../types.js";

/**
 * The one "Now" line at the foot of a coding session, over its box (Arun, 2026-12-16: the chat "feels so cluttered and noisy with all
 * of these notes… should feel really focused and refined"; T3 Code's Now rows). Worked out from what is live each time it is drawn,
 * never written into the session's log: the single thing going on that matters most, or nothing. In order: threads being brought
 * together (its step and clock, as the Bring together card has it), linked threads at work (as the sidebar's rings have them), this
 * thread's work being checked. What waits on the person is the dock's (DecisionDock.tsx), so it is said here only where the dock has
 * no card for it: a merge ready to commit, a linked thread that needs you.
 */
export interface NowLine {
  text: string;
  /** "needs": waits on the person (amber dot); else live (the accent's). */
  tone: "live" | "needs";
  title?: string;
  /** The card it is about, to scroll to when pressed. */
  seq?: number;
}

export interface NowFacts {
  sid: string;
  events: readonly SessionEvent[];
  /** The app's live read of every session (Attention.tsx AttentionState): which run now, which are being checked, which need you. */
  working: { has(sid: string): boolean };
  checking: { get(sid: string): CheckingNow | undefined };
  needs: (sid: string) => boolean;
  now: number;
}

/** The only events it reads: the feed keeps these in a short list of their own (useLogMemo), not the whole log read every second. */
export const nowEvent = (e: SessionEvent): boolean => /^(split\.(combine|proposed)|group\.ended|thread\.(started|unlinked))$/.test(e.body.type);

/** 42s, 3:07, 1:02:11. */
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (x: number) => String(x).padStart(2, "0");
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function nowLine({ sid, events, working, checking, needs, now }: NowFacts): NowLine | null {
  // Bringing threads together: its newest card, while it goes (thread-combine.ts states).
  const last = events.findLast((e) => e.body.type === "split.combine");
  if (last?.body.type === "split.combine") {
    const v = last.body.view;
    const merges = v.steps.filter((s) => s.kind === "merge" && s.mark !== "skip");
    const n = merges.length;
    // A merge an end check holds is drawn in that card (ThreadSplit.tsx CombineCard): pressed, that's where it goes.
    const end = events.findLast((e) => e.body.type === "group.ended");
    const seq = end && end.seq < last.seq && events.some((e) => e.seq > end.seq && e.seq <= last.seq && e.body.type === "split.combine" && e.body.view.id === v.id) ? end.seq : last.seq;
    const clash = v.conflicts.findLast((c) => !c.settled);
    const step =
      v.state === "merging" ? (n > 1 ? `merging ${Math.min(merges.filter((s) => s.mark === "done").length + 1, n)} of ${n}` : "merging")
      : v.state === "settling" ? `settling a clash${clash ? ` in ${clash.file.split("/").pop()}` : ""}`
      : v.state === "checking" ? "checks running"
      : v.state === "committing" ? "committing"
      : "";
    if (step) {
      const since = events.find((e) => e.body.type === "split.combine" && e.body.view.id === v.id)?.ts ?? last.ts;
      return { text: `Bringing ${plural(n, "thread")} together · ${step} · ${clock(now - since)}`, tone: "live", seq };
    }
    if (v.state === "ready" && v.steps.some((s) => s.kind === "commit" && s.mark === "ask")) return { text: `${plural(n, "thread")} merged and checked · ready to commit`, tone: "needs", seq };
  }
  // Linked threads this one started, still linked: how many work (or are being checked), are done, need you.
  const gone = new Set(events.flatMap((e) => (e.body.type === "thread.unlinked" ? [e.body.sid] : [])));
  const linked = [...new Set(events.flatMap((e) => (e.body.type === "thread.started" && !gone.has(e.body.sid) ? [e.body.sid] : [])))];
  if (linked.length) {
    const busy = linked.filter((s) => working.has(s) || !!checking.get(s)).length;
    const asks = linked.filter((s) => needs(s) && !working.has(s)).length;
    const done = linked.length - busy - asks;
    const seq = events.findLast((e) => e.body.type === "split.proposed" || e.body.type === "thread.started")?.seq;
    const tail = `${done ? ` · ${done} done` : ""}${asks && busy ? ` · ${asks} need${asks === 1 ? "s" : ""} you` : ""}`;
    if (busy) return { text: `${plural(busy, "linked thread")} working${tail}`, tone: "live", ...(seq ? { seq } : {}) };
    if (asks) return { text: `${plural(asks, "linked thread")} need${asks === 1 ? "s" : ""} you`, tone: "needs", ...(seq ? { seq } : {}) };
  }
  // This thread's work being checked, its turn over (checking-now.ts).
  const c = checking.get(sid);
  if (c) return { text: checkingWord(c, now), tone: "live", title: checkingTitle(c) };
  return null;
}
