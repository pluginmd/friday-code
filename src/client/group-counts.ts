import type { StripTask } from "../group-run.js";

/** One bucket per linked thread, so the numbers beside "N linked" always add up to N. */
export type Bucket = "needs" | "working" | "done" | "queued" | "idle";

/**
 * Where one linked thread stands, for the group's counts: needs you (waiting on the person, its checks failed, or an open ask about it),
 * working (running, or just opened), done, queued (not started yet), or idle (it ended a turn without saying it was done, or stopped).
 * An ask about no thread in particular (the budget) is not a thread and isn't counted here: it shows as its own card.
 */
export function bucketOf(t: Pick<StripTask, "sid" | "state" | "files" | "spent" | "ended">, asked: ReadonlySet<string>): Bucket {
  if (t.state === "blocked" || t.state === "failed-check" || (t.sid && asked.has(t.sid))) return "needs";
  if (t.state === "running") return "working";
  if (t.state === "done" || t.state === "done-unchecked") return "done";
  if (t.state === "waiting") return "queued";
  if (t.state === "idle" && !t.ended && !t.files && !t.spent) return "working";
  return "idle";
}

export function groupCounts(tasks: readonly Pick<StripTask, "sid" | "state" | "files" | "spent" | "ended">[], open: readonly { sid?: string }[]): Record<Bucket, number> {
  const asked = new Set(open.flatMap((o) => (o.sid ? [o.sid] : [])));
  const out: Record<Bucket, number> = { needs: 0, working: 0, done: 0, queued: 0, idle: 0 };
  for (const t of tasks) out[bucketOf(t, asked)]++;
  return out;
}
