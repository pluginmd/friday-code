import { cpus, loadavg } from "node:os";

/**
 * One queue over every heavy check on this computer (the checks research, 2026-12-14, recommendation 3): a turn's type check, lint and
 * tests start side by side, but no more than about half the cores' worth run at once across every thread, so four linked threads
 * don't run four suites at once and slow each other down. The wall time is the longest check, not the sum, and threads stop fighting
 * over the CPU.
 */
export const HEAVY_AT_ONCE = Math.max(2, Math.min(6, Math.floor(cpus().length / 2)));

let running = 0;
const waiting: (() => void)[] = [];

/**
 * This computer is overloaded: its load over the last minute is above its cores (Arun, 2026-12-15: "Hold off heavy work when the
 * machine is overloaded"; threads' suites side by side took the load to 116 on 18 cores on 2026-12-14, and every timeout then was the
 * load's, not the code's). Windows has no load average (0), so never there.
 */
export const overloaded = (): boolean => loadavg()[0]! > cpus().length;

/** What heavySlot asks before a second check starts: nothing until the app turns the gate on (gateOnLoad), so tests run as they did. */
let gate: () => boolean = () => false;
export function gateOnLoad(busy: () => boolean = overloaded): void {
  gate = busy;
}

/** The longest a heavy check waits for the load to ease before it runs anyway: a computer busy with something else doesn't stop it. */
export const CALM_WAIT_MS = 10 * 60_000;

/** Waits while `busy()` holds, looking every `step`, for at most `most`. */
export async function calm(busy: () => boolean = () => gate(), most = CALM_WAIT_MS, step = 5000): Promise<void> {
  const until = Date.now() + most;
  while (busy() && Date.now() < until) await new Promise((r) => setTimeout(r, step).unref?.());
}

/**
 * Runs `job` when a slot is free; slots are handed out in the order asked. One that would start on an overloaded computer while another
 * check runs waits for the load to ease first (calm), ten minutes at most: the first one always starts.
 */
export async function heavySlot<T>(job: () => Promise<T>, cap = HEAVY_AT_ONCE, busy: () => boolean = () => gate()): Promise<T> {
  if (running >= cap) await new Promise<void>((r) => waiting.push(r));
  running++;
  if (running > 1) await calm(busy);
  try {
    return await job();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

/** How many heavy checks run now, and how many wait (for tests). */
export const heavyLoad = () => ({ running, waiting: waiting.length });

/**
 * How long a check may run before it is said to hang, learned from its last runs (the checks research, recommendation 6): three times
 * the median of the last five, two minutes at least, the old fifteen at most. Unknown until it has run once.
 */
const took = new Map<string, number[]>();
export function learnedTimeoutSec(key: string, fallback = 900): number {
  const t = took.get(key);
  if (!t?.length) return fallback;
  const m = [...t].sort((a, b) => a - b)[Math.floor(t.length / 2)]!;
  return Math.round(Math.min(fallback, Math.max(120, (3 * m) / 1000)));
}
export function learnTook(key: string, ms: number): void {
  const t = took.get(key) ?? [];
  t.push(ms);
  if (t.length > 5) t.shift();
  took.set(key, t);
}
