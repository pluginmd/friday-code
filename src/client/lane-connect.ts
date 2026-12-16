import { useSyncExternalStore } from "react";

/**
 * Where this page is with bringing an offline coding tool of mine back, by session and lane (Arun, 2026-12-12: "fix the coding
 * tools disconnecting, when away from a thread.... like on load it should be auto connected"). Opening a session starts its
 * offline tools again by itself (Activity's quiet reconnect); this is what the feed reads meanwhile, so it says nothing while a
 * start is on its way, "Connecting" only once one takes a while, and "went offline" with Reconnect only once one has failed, and why.
 */
export type LaneConnect = { phase: "connecting"; at: number; tries: number } | { phase: "failed"; at: number; tries: number; why: string };

/** A start that takes longer than this is said on the page ("Connecting…"); shorter, nothing shows at all. */
export const CONNECT_QUIET_MS = 1_500;
/** Starts tried by themselves before the notice shows Reconnect, and the wait before each one after the first. */
export const CONNECT_RETRIES_MS = [0, 4_000, 15_000] as const;

const by = new Map<string, LaneConnect>();
const subs = new Set<() => void>();
const key = (sid: string, lane: string) => `${sid}|${lane}`;
const tell = () => subs.forEach((f) => f());

export function laneConnect(sid: string, lane: string): LaneConnect | undefined {
  return by.get(key(sid, lane));
}
export function connecting(sid: string, lane: string): void {
  const was = by.get(key(sid, lane));
  by.set(key(sid, lane), { phase: "connecting", at: Date.now(), tries: (was?.tries ?? 0) + 1 });
  tell();
}
export function connectFailed(sid: string, lane: string, why: string): void {
  const was = by.get(key(sid, lane));
  by.set(key(sid, lane), { phase: "failed", at: Date.now(), tries: was?.tries ?? 1, why });
  tell();
}
/** Back (or no longer mine to bring back): forgotten, so a later drop starts afresh. */
export function connectDone(sid: string, lane: string): void {
  if (by.delete(key(sid, lane))) tell();
}

/** Whether another quiet start is due for this lane now: under the tries, and its wait since the last one over. */
export function retryDue(c: LaneConnect | undefined, now = Date.now()): boolean {
  if (!c) return true;
  if (c.phase === "connecting") return false;
  const wait = CONNECT_RETRIES_MS[c.tries];
  return wait !== undefined && now - c.at >= wait;
}

/** What the feed shows for an offline lane of mine: nothing yet, a quiet "Connecting", or the notice with Reconnect. */
export function connectView(c: LaneConnect | undefined, now = Date.now()): "none" | "connecting" | "failed" {
  if (!c) return "none";
  if (c.phase === "connecting") return now - c.at >= CONNECT_QUIET_MS ? "connecting" : "none";
  return CONNECT_RETRIES_MS[c.tries] === undefined ? "failed" : "connecting";
}

export function useLaneConnect(sid: string, lane: string): LaneConnect | undefined {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => by.get(key(sid, lane)),
  );
}
