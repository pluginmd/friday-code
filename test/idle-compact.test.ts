import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CACHE_TTL_MS, IDLE_LEAD_MS, IDLE_MIN_CONTEXT, IdleCompactor, idleCompactOn, idlePlan, idleThreshold, idleView, setIdleCompact, type IdleDeps, type IdleView } from "../src/engine/idle-compact.js";
import { cacheTtlOf } from "../src/runner/adapters.js";
import { initialState } from "../src/session/projection.js";
import type { SessionEvent } from "../src/types.js";

/** Idle compaction timed to the prompt cache (engine/idle-compact.ts): the decision, the timer on a fake clock, and what is read from the log. */

const MIN = 60_000;
const T0 = 1_000_000_000_000;
const view = (o: Partial<IdleView> = {}): IdleView => ({ tool: "claude", on: true, freehand: false, runStatus: "idle", turnRunning: false, queued: 0, asks: 0, background: 0, terminal: false, compactFailed: false, context: 250_000, usageAt: T0, ttlMs: 5 * MIN, compacted: false, ...o });
const why = (v: IdleView, now = T0 + MIN) => {
  const p = idlePlan(v, now);
  return p.ok ? "ok" : p.why;
};

test("the window ends when the cache does and opens two minutes before: 5 minutes, 1 hour, and none said", () => {
  const five = idlePlan(view(), T0 + MIN);
  assert.ok(five.ok);
  assert.equal(five.endMs, T0 + 5 * MIN);
  assert.equal(five.startMs, T0 + 3 * MIN);
  assert.equal(five.assumed, false);
  const hour = idlePlan(view({ ttlMs: 60 * MIN }), T0 + MIN);
  assert.ok(hour.ok);
  assert.equal(hour.startMs, T0 + 58 * MIN);
  assert.equal(hour.endMs, T0 + 60 * MIN);
  // A request served wholly from the cache said nothing and the lane never did: the short cache, the safe side.
  const none = idlePlan(view({ ttlMs: undefined }), T0 + MIN);
  assert.ok(none.ok);
  assert.equal(none.endMs, T0 + DEFAULT_CACHE_TTL_MS);
  assert.equal(none.assumed, true);
  assert.equal(IDLE_LEAD_MS, 2 * MIN);
});

test("TTL boundaries: still planned a millisecond before the cache ends, left alone at the end and after it", () => {
  assert.equal(why(view(), T0 + 5 * MIN - 1), "ok");
  assert.equal(why(view(), T0 + 5 * MIN), "expired");
  assert.equal(why(view(), T0 + 30 * MIN), "expired");
  // Inside the lead already (the lane went idle with under two minutes of cache left): starts at once, never before the turn ended.
  const late = idlePlan(view({ usageAt: T0 - 4 * MIN }), T0);
  assert.ok(late.ok);
  assert.equal(late.startMs, T0 - MIN, "already open: the start is in the past, so the timer is due at once");
  const early = idlePlan(view({ ttlMs: 90_000 }), T0);
  assert.ok(early.ok);
  assert.equal(early.startMs, T0, "a cache shorter than the lead starts when the turn ended");
});

test("only a long conversation: 100k, or half a smaller window", () => {
  assert.equal(why(view({ context: IDLE_MIN_CONTEXT - 1 })), "small");
  assert.equal(why(view({ context: IDLE_MIN_CONTEXT })), "ok");
  assert.equal(idleThreshold(), IDLE_MIN_CONTEXT);
  assert.equal(idleThreshold(1_000_000), IDLE_MIN_CONTEXT);
  assert.equal(idleThreshold(120_000), 60_000);
  assert.equal(why(view({ context: 70_000, window: 120_000 })), "ok");
  assert.equal(why(view({ context: 50_000, window: 120_000 })), "small");
  assert.equal(why(view({ usageAt: 0 })), "unknown");
});

test("never during a turn, nor with the lane paused, waiting on a person or failed", () => {
  assert.equal(why(view({ turnRunning: true })), "busy");
  assert.equal(why(view({ runStatus: "running" })), "busy");
  assert.equal(why(view({ runStatus: "paused" })), "busy");
  assert.equal(why(view({ runStatus: "waiting_for_human" })), "busy");
  assert.equal(why(view({ runStatus: "error" })), "busy");
});

test("a waiting queue, an open ask, a background task or the person's terminal each keep it off", () => {
  assert.equal(why(view({ queued: 1 })), "queued");
  assert.equal(why(view({ asks: 1 })), "asks");
  assert.equal(why(view({ background: 1 })), "background");
  assert.equal(why(view({ terminal: true })), "terminal");
});

test("the off switch, a tool without a cache that expires, Freehand, a failed /compact and one already done", () => {
  assert.equal(why(view({ on: false })), "off");
  for (const tool of ["codex", "cursor", "gemini", undefined] as const) assert.equal(why(view({ tool })), "tool", String(tool));
  assert.equal(why(view({ freehand: true })), "freehand");
  assert.equal(why(view({ compactFailed: true })), "failed");
  assert.equal(why(view({ compacted: true })), "compacted");
});

/** A fake clock and timers: time moves only when the test says. */
function rig(first: IdleView | null) {
  let now = T0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let current: IdleView | null = first;
  const compacted: IdleView[] = [];
  let accept = true;
  const deps: IdleDeps = {
    now: () => now,
    setTimer: (fn, ms) => (timers.set(++seq, { at: now + ms, fn }), seq),
    clearTimer: (h) => void timers.delete(h as number),
    view: async () => current,
    compact: async (v) => (compacted.push(v), accept),
  };
  const c = new IdleCompactor(deps);
  /** Moves the clock, firing what is due in order, and lets what each fires finish. */
  const advance = async (ms: number) => {
    const to = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = Math.max(now, due[1].at);
      due[1].fn();
      for (let i = 0; i < 10; i++) await Promise.resolve();
    }
    now = to;
  };
  return { c, advance, compacted, timers, set: (v: IdleView | null) => (current = v), accept: (a: boolean) => (accept = a), at: () => now };
}

test("the timer fires two minutes before the cache ends, and not a moment earlier", async () => {
  const r = rig(view());
  const plan = await r.c.arm();
  assert.ok(plan?.ok);
  await r.advance(3 * MIN - 1);
  assert.equal(r.compacted.length, 0, "a warm cache is left alone");
  await r.advance(1);
  assert.equal(r.compacted.length, 1);
  await r.advance(10 * MIN);
  assert.equal(r.compacted.length, 1, "once");
});

test("on a 1 hour cache nothing happens for 58 minutes", async () => {
  const r = rig(view({ ttlMs: 60 * MIN }));
  await r.c.arm();
  await r.advance(57 * MIN);
  assert.equal(r.compacted.length, 0);
  await r.advance(MIN);
  assert.equal(r.compacted.length, 1);
});

test("a message queued, a turn begun, or the switch turned off while it waits cancels it: the lane is asked again when the timer fires", async () => {
  for (const change of [{ queued: 1 }, { turnRunning: true }, { runStatus: "running" as const }, { on: false }, { compacted: true }, { asks: 1 }]) {
    const r = rig(view());
    await r.c.arm();
    await r.advance(2 * MIN);
    r.set(view(change));
    await r.advance(10 * MIN);
    assert.equal(r.compacted.length, 0, JSON.stringify(change));
  }
});

test("a turn starting cancels the timer; the next idle moment arms it again from the new turn's end", async () => {
  const r = rig(view());
  await r.c.arm();
  await r.advance(MIN);
  r.c.cancel();
  assert.equal(r.timers.size, 0);
  await r.advance(10 * MIN);
  assert.equal(r.compacted.length, 0);
  // The new turn ended at "now", with a fresh cache.
  r.set(view({ usageAt: r.at() }));
  await r.c.arm();
  await r.advance(3 * MIN - 1);
  assert.equal(r.compacted.length, 0);
  await r.advance(1);
  assert.equal(r.compacted.length, 1);
});

test("arming again replaces the timer, and a view that comes back after a cancel plans nothing", async () => {
  const r = rig(view());
  await r.c.arm();
  await r.c.arm();
  assert.equal(r.timers.size, 1);
  const slow = rig(view());
  const pending = slow.c.arm();
  slow.c.cancel();
  await pending;
  assert.equal(slow.timers.size, 0);
});

test("a lane that is gone, or already past its cache, sets no timer", async () => {
  assert.equal(await rig(null).c.arm(), null);
  const r = rig(view({ usageAt: T0 - 10 * MIN }));
  const p = await r.c.arm();
  assert.ok(p && !p.ok && p.why === "expired");
  assert.equal(r.timers.size, 0);
});

test("a compaction that cannot start (a turn began meanwhile) is not tried again by itself", async () => {
  const r = rig(view());
  r.accept(false);
  await r.c.arm();
  await r.advance(20 * MIN);
  assert.equal(r.compacted.length, 1);
});

// ── What is read from the log ──

const ev = (seq: number, ts: number, body: unknown, lane?: string): SessionEvent => ({ seq, ts, actor: { kind: "agent", id: "e", name: "Claude Code" }, ...(lane ? { lane } : {}), body }) as SessionEvent;
const usage = (seq: number, ts: number, extra: Record<string, unknown> = {}, lane?: string) => ev(seq, ts, { type: "agent.usage", tool: "claude", input: 10, cached: 200_000, output: 5, context: 250_000, window: 1_000_000, ...extra }, lane);
const state = () => initialState("s");

test("the lane's last usage says how full it was, when, and the cache's length, remembered from an earlier turn when the last said none", () => {
  const events = [usage(1, T0 - 10 * MIN, { cacheTtl: 3_600_000 }), usage(2, T0, { context: 180_000 })];
  const v = idleView(state(), events, "main");
  assert.equal(v.context, 180_000);
  assert.equal(v.usageAt, T0);
  assert.equal(v.ttlMs, 3_600_000);
  assert.equal(v.window, 1_000_000);
  assert.equal(v.compacted, false);
  assert.equal(idleView(state(), [usage(1, T0)], "main").ttlMs, undefined);
});

test("a compaction after the last usage, by Friday while idle or by the tool, leaves nothing to tidy; a later turn's usage opens it again", () => {
  const idle = ev(3, T0 + 1, { type: "context.compacted", tool: "claude", before: 250_000, idle: true });
  assert.equal(idleView(state(), [usage(1, T0), idle], "main").compacted, true);
  assert.equal(idleView(state(), [usage(1, T0), idle, usage(4, T0 + MIN)], "main").compacted, false);
  assert.equal(idleView(state(), [usage(1, T0), ev(3, T0 + 1, { type: "context.compacted", before: 1, auto: true })], "main").compacted, true);
});

test("another lane's usage and tasks are not this lane's", () => {
  const events = [usage(1, T0, { context: 300_000 }, "other"), usage(2, T0 + 5, { context: 120_000 }), ev(3, T0 + 6, { type: "agent.task", id: "t", status: "running", background: true }, "other")];
  const v = idleView(state(), events, "main");
  assert.equal(v.context, 120_000);
  assert.equal(v.background, 0);
  assert.equal(idleView(state(), events, "other").background, 1);
});

test("a background task still running counts, one that finished does not", () => {
  const task = (seq: number, status: string) => ev(seq, T0, { type: "agent.task", id: "t1", status, background: true });
  assert.equal(idleView(state(), [usage(1, T0), task(2, "running")], "main").background, 1);
  assert.equal(idleView(state(), [usage(1, T0), task(2, "running"), task(3, "done")], "main").background, 0);
});

test("Claude Code's usage names the cache: 1 hour, 5 minutes, or nothing when a request wrote none", () => {
  assert.deepEqual(cacheTtlOf({ cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 34780 } }), { cacheTtl: 3_600_000 });
  assert.deepEqual(cacheTtlOf({ cache_creation: { ephemeral_5m_input_tokens: 900, ephemeral_1h_input_tokens: 0 } }), { cacheTtl: 300_000 });
  assert.deepEqual(cacheTtlOf({ cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } }), {});
  assert.deepEqual(cacheTtlOf({}), {});
  assert.deepEqual(cacheTtlOf(undefined), {});
  // The last request wrote nothing, but one earlier in the turn did: the turn's total names the cache.
  assert.deepEqual(cacheTtlOf({ cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 500 }, iterations: [{ type: "message", cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } }] }), { cacheTtl: 3_600_000 });
});

test("the switch is off unless the person turns it on, and a change is read at once", async () => {
  const kv = new Map<string, string>();
  const redis = { get: async (k: string) => kv.get(k) ?? null, set: async (k: string, v: string) => void kv.set(k, v) } as never;
  assert.equal(await idleCompactOn(redis, "t:", "u1", 1), false, "never set: nothing compacts in the background");
  await setIdleCompact(redis, "t:", "u1", true);
  assert.equal(await idleCompactOn(redis, "t:", "u1"), true);
  await setIdleCompact(redis, "t:", "u1", false);
  assert.equal(await idleCompactOn(redis, "t:", "u1"), false);
  await setIdleCompact(redis, "t:", "u1", true);
  assert.equal(await idleCompactOn(redis, "t:", "u1"), true);
});
