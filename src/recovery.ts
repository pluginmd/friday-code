import { heldByPerson } from "./held.js";
import { limitHit, policyFlagged, signedOut } from "./limit-reset.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";

/**
 * After a run ends, whether Friday starts it again by itself: one rule for every kind of session, the crew's on the desktop and
 * the hosted service, rooms running on their own (overview audit, 2026-12-12: four copies of this had drifted, and only one of
 * them left alone a lane the person had stopped or a turn its provider had flagged).
 */

/** Minutes before each try again after an error: three at most for one piece of work. */
export const RETRY_WAITS_MIN = [2, 10, 30];

export type RetryDecision = { retry: true; at: number; attempt: number } | { retry: false; why: "not-an-error" | "cut" | "held" | "flagged" | "limit" | "signed-out" | "spent" };

/**
 * Whether a run that ended on an error is tried again, and when. Never one the person has told to stop or hold (held.ts), one
 * its provider's safeguards stopped, a usage limit (its own path waits that out), or a tool that isn't signed in (nothing comes
 * of trying again). Tries are counted since the lane's current piece of work began: a person's message, a task or board item,
 * or (with `nudges`, for rooms running on their own) Friday's own nudge to it.
 */
export function retryAfterError(
  events: readonly SessionEvent[],
  lane: string,
  end: SessionEvent,
  o: { by: string; now?: number; scaleMs?: number; nudges?: boolean },
): RetryDecision {
  if (end.body.type !== "run.ended" || end.body.outcome !== "error") return { retry: false, why: "not-an-error" };
  if (end.body.cut) return { retry: false, why: "cut" };
  const error = end.body.error;
  if (heldByPerson(events as SessionEvent[], lane)) return { retry: false, why: "held" };
  if (policyFlagged(error)) return { retry: false, why: "flagged" };
  if (limitHit(error, end.ts)) return { retry: false, why: "limit" };
  if (signedOut(error)) return { retry: false, why: "signed-out" };
  const on = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
  const from =
    events.findLast(
      (e) => on(e) && e.body.type === "instruction" && (e.actor.kind === "human" || e.body.mesh?.kind === "task" || !!e.body.mesh?.board || (!!o.nudges && e.body.mesh?.fromName === "Friday")),
    )?.seq ?? 0;
  const attempt = events.filter((e) => e.seq > from && on(e) && e.body.type === "resume.scheduled" && e.actor.id === o.by).length;
  const wait = RETRY_WAITS_MIN[attempt];
  if (wait === undefined) return { retry: false, why: "spent" };
  return { retry: true, at: (o.now ?? Date.now()) + wait * (o.scaleMs ?? 60_000), attempt: attempt + 1 };
}

/** How many brief rate limits (a per-minute 429) in half an hour are waited out before one is taken as the plan's allowance. */
export const SHORT_LIMIT_TRIES = 3;

/**
 * A brief rate limit, not the plan's allowance: the turn is tried again in a moment, doubling each time, a few times in half an
 * hour, rather than the lane moved to its backup for hours (2026-10-27 audit: a per-minute 429 put a teammate on its backup for
 * five hours). Returns when to try again, recording the try in `seen`, or null when that's spent and the limit is treated as real.
 */
export function waitOutShortLimit(seen: Map<string, number[]>, key: string, o: { now?: number; baseMs?: number } = {}): number | null {
  const now = o.now ?? Date.now();
  const recent = (seen.get(key) ?? []).filter((at) => now - at < 30 * 60_000);
  if (recent.length >= SHORT_LIMIT_TRIES) return null;
  seen.set(key, [...recent, now]);
  return now + (o.baseMs ?? 30_000) * 2 ** recent.length;
}
