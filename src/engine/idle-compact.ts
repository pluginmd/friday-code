/**
 * Idle compaction timed to the prompt cache (the rules and constants are T3 Code's IdleCompaction.ts, MIT, pingdotgg/t3code;
 * rewritten here, not copied).
 *
 * Claude Code caches a conversation's prompt for 5 minutes, or 1 hour on the extended cache, counted from its last request. A
 * lane left idle with a big conversation pays for all of it again, uncached, on its next message. Compacting it just before the
 * cache runs out is the cheap moment: the summary is written while the conversation is still read at the cached price, and the
 * next message then reads a short summary instead of the whole. Never earlier (a warm cache is worth keeping, and a conversation
 * compacted too soon loses detail for nothing) and never after (the read would be full price anyway).
 *
 * What tells us when the cache ends: Claude Code's usage splits what a request wrote into `ephemeral_5m_input_tokens` and
 * `ephemeral_1h_input_tokens` (runner/adapters.ts cacheTtlOf), carried on the turn's agent.usage as `cacheTtl`. A turn served wholly
 * from the cache writes nothing and says nothing, so the last known length on the lane stands in, and the short 5 minutes when
 * there is none (the safe side: it compacts a little early on a long cache, never late).
 *
 * This file is the decision (idlePlan, idleView) and the timer (IdleCompactor, with a clock it is given so a test drives it); the
 * lane host (hub.ts) supplies the view and does the compacting.
 */
import type { Redis } from "ioredis";
import { MAIN_LANE, type EngineTool } from "../types.js";
import { pendingFor, type SessionState } from "../session/projection.js";
import type { SessionEvent } from "../types.js";

/** Below this much context a cold re-read is cheap, so compacting would lose detail for little saving (Claude Code's own floor). */
export const IDLE_MIN_CONTEXT = 100_000;
/** Start this long before the cache ends: enough to compact while it is still warm. */
export const IDLE_LEAD_MS = 2 * 60_000;
/** The cache's length when nothing says: the short one. */
export const DEFAULT_CACHE_TTL_MS = 5 * 60_000;
/** The lead, or FRIDAY_IDLE_LEAD_MS where a test needs it short. */
export const idleLeadMs = (): number => Number(process.env.FRIDAY_IDLE_LEAD_MS) || IDLE_LEAD_MS;
/** The tools it is for: Claude Code's cache expires; Codex's does not. */
export const IDLE_TOOLS: ReadonlySet<EngineTool> = new Set<EngineTool>(["claude"]);

/** What the decision reads about a lane. */
export interface IdleView {
  tool?: EngineTool;
  /** Settings › Coding tools › Tidy context while idle. */
  on: boolean;
  /** Freehand: the tool decides for itself, Friday adds nothing. */
  freehand: boolean;
  /** The lane's run: only an idle lane is tidied (not running, paused, waiting for a person, or ended in an error). */
  runStatus: "idle" | "running" | "paused" | "waiting_for_human" | "error";
  /** A turn is in flight on this lane's connection. */
  turnRunning: boolean;
  /** Messages waiting in its queue, whoever's: they start a turn that refreshes the cache anyway, and are never held up. */
  queued: number;
  /** Approvals and questions waiting on a person. */
  asks: number;
  /** Background tasks of its tool still going: their report belongs in the next turn, a compaction would swallow it. */
  background: number;
  /** Open in the host's terminal: the conversation is theirs there. */
  terminal: boolean;
  /** Its /compact failed on this connection. */
  compactFailed: boolean;
  /** How full its context was at the end of its last turn, its model's window, and when that turn ended (ms). */
  context: number;
  window?: number;
  usageAt: number;
  /** The cache length its last request reported, or the last one the lane ever did; undefined when none has. */
  ttlMs?: number;
  /** Already compacted since (by Friday while idle, or by the tool itself). */
  compacted: boolean;
}

export type IdleSkip = "off" | "tool" | "freehand" | "busy" | "queued" | "asks" | "background" | "terminal" | "failed" | "compacted" | "small" | "unknown" | "expired";

export type IdlePlan = { ok: true; startMs: number; endMs: number; ttlMs: number; assumed: boolean } | { ok: false; why: IdleSkip };

/** How much context is worth compacting: 100k, or half the model's window when that is smaller (room for the summary). */
export const idleThreshold = (window?: number): number => (window ? Math.min(IDLE_MIN_CONTEXT, Math.round(window / 2)) : IDLE_MIN_CONTEXT);

/**
 * When an idle lane should be compacted, or why not. The window ends when the cache of its last request does; a lane past that
 * is left alone, since compacting then pays the uncached read the next message would pay anyway.
 */
export function idlePlan(v: IdleView, now: number): IdlePlan {
  if (!v.on) return { ok: false, why: "off" };
  if (!v.tool || !IDLE_TOOLS.has(v.tool)) return { ok: false, why: "tool" };
  if (v.freehand) return { ok: false, why: "freehand" };
  if (v.runStatus !== "idle" || v.turnRunning) return { ok: false, why: "busy" };
  if (v.queued > 0) return { ok: false, why: "queued" };
  if (v.asks > 0) return { ok: false, why: "asks" };
  if (v.background > 0) return { ok: false, why: "background" };
  if (v.terminal) return { ok: false, why: "terminal" };
  if (v.compactFailed) return { ok: false, why: "failed" };
  if (v.compacted) return { ok: false, why: "compacted" };
  if (v.context < idleThreshold(v.window)) return { ok: false, why: "small" };
  if (!(v.usageAt > 0)) return { ok: false, why: "unknown" };
  const assumed = !v.ttlMs;
  const ttlMs = v.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const endMs = v.usageAt + ttlMs;
  if (now >= endMs) return { ok: false, why: "expired" };
  return { ok: true, startMs: Math.max(v.usageAt, endMs - idleLeadMs()), endMs, ttlMs, assumed };
}

/** The lane's events and state, read for the decision (what the hub knows of the connection is added by it). */
export function idleView(state: SessionState, events: readonly SessionEvent[], lane: string): Pick<IdleView, "runStatus" | "queued" | "asks" | "background" | "terminal" | "context" | "window" | "usageAt" | "ttlMs" | "compacted"> {
  const mine = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
  const run = lane === MAIN_LANE ? state.run : (state.laneRuns[lane] ?? { status: "idle" as const });
  let context = 0;
  let window: number | undefined;
  let usageAt = 0;
  let ttlMs: number | undefined;
  let compacted = false;
  let decided = false;
  const tasks = new Map<string, boolean>();
  // Backwards from the end: whichever of a turn's usage and a compaction came last says where the lane stands. A compaction the
  // tool or Friday did after the last usage leaves nothing to tidy; a usage after it is a later turn's, and the one to time by.
  for (let i = events.length - 1, seen = 0; i >= 0 && seen < 4000; i--) {
    const e = events[i]!;
    if (!mine(e)) continue;
    seen++;
    const b = e.body;
    if (b.type === "agent.task" && b.background === true && !tasks.has(b.id)) tasks.set(b.id, b.status === "running");
    if (b.type === "context.compacted" && !decided) {
      compacted = true;
      decided = true;
    } else if (b.type === "agent.usage") {
      if (!decided) {
        decided = true;
        context = b.context ?? 0;
        window = b.window;
        usageAt = e.ts;
      }
      if (b.cacheTtl && ttlMs === undefined) ttlMs = b.cacheTtl;
    }
  }
  const owned = (seq: number) => {
    const at = events.find((x) => x.seq === seq);
    return !!at && mine(at);
  };
  const asks = Object.values(state.approvals ?? {}).filter((a) => owned(a.seq)).length + Object.values(state.asks ?? {}).filter((a) => owned(a.seq)).length;
  return {
    runStatus: run.status,
    queued: pendingFor(state, lane).length,
    asks,
    background: [...tasks.values()].filter(Boolean).length,
    terminal: !!state.terminals?.[lane],
    context,
    ...(window ? { window } : {}),
    usageAt,
    ...(ttlMs ? { ttlMs } : {}),
    compacted,
  };
}

export interface IdleDeps {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (h: unknown) => void;
  /** The lane as it stands now; null when it is gone. */
  view: () => Promise<IdleView | null>;
  /** Compacts it; false when it could not start (a turn began meanwhile). Called only with every check passed. */
  compact: (v: IdleView) => Promise<boolean>;
}

/**
 * One lane's timer. `arm` after anything that leaves the lane idle (a turn ended, the lane attached), `cancel` when a turn starts
 * or the lane goes. The decision is made again when the timer fires: what happened since (a message queued, a turn begun, a
 * switch turned off) wins over what was planned.
 */
export class IdleCompactor {
  private timer: unknown = null;
  private gen = 0;
  constructor(private d: IdleDeps) {}

  /** Plans from the lane as it stands and sets the timer; returns the plan, for the log and tests. */
  async arm(): Promise<IdlePlan | null> {
    this.cancel();
    const gen = this.gen;
    const v = await this.d.view().catch(() => null);
    // Armed again, or cancelled, while the view was read.
    if (!v || gen !== this.gen) return null;
    const plan = idlePlan(v, this.d.now());
    if (!plan.ok) return plan;
    this.timer = this.d.setTimer(() => void this.fire(gen), Math.max(0, plan.startMs - this.d.now()));
    return plan;
  }

  cancel(): void {
    this.gen++;
    if (this.timer !== null) this.d.clearTimer(this.timer);
    this.timer = null;
  }

  private async fire(gen: number): Promise<void> {
    if (gen !== this.gen) return;
    this.timer = null;
    const v = await this.d.view().catch(() => null);
    if (!v || gen !== this.gen) return;
    const plan = idlePlan(v, this.d.now());
    if (!plan.ok) return;
    // Early (a clock that moved, a timer that fired short): wait out the rest.
    if (this.d.now() < plan.startMs) {
      this.timer = this.d.setTimer(() => void this.fire(gen), plan.startMs - this.d.now());
      return;
    }
    await this.d.compact(v).catch(() => false);
  }
}

/**
 * The switch (Settings › Coding tools › Tidy context while idle, GET/PUT /api/idle-compact in routes/idle-compact.ts): a person's, off
 * unless they turn it on, kept by Friday since every lane's timer reads it. Read again at most every few seconds per person. It was
 * on unless turned off, and a person who stepped away for three minutes came back to a conversation compacted under them (Arun,
 * 2026-12-16: "look into background idle compaction as well"): nothing compacts in the background unless they asked for it.
 */
export const idleCompactKey = (prefix: string, who: string) => `${prefix}idle-compact:${who}`;
const seen = new Map<string, { on: boolean; at: number }>();

export async function idleCompactOn(redis: Pick<Redis, "get">, prefix: string, who: string, now = Date.now()): Promise<boolean> {
  const key = idleCompactKey(prefix, who);
  const had = seen.get(key);
  if (had && now - had.at < 5_000) return had.on;
  const on = (await redis.get(key).catch(() => null)) === "1";
  seen.set(key, { on, at: now });
  return on;
}

/** Keeps the person's choice and what lanes read right away. */
export async function setIdleCompact(redis: Pick<Redis, "set">, prefix: string, who: string, on: boolean): Promise<void> {
  await redis.set(idleCompactKey(prefix, who), on ? "1" : "0");
  seen.set(idleCompactKey(prefix, who), { on, at: Date.now() });
}
