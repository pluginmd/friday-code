import { useSyncExternalStore } from "react";

/**
 * One timer per period for every component that asks for the time every so often. `useNow` used to start its own interval in each
 * call, and a sidebar draws a row per thread, so 200 threads meant 200 timers each re-rendering its row every 30 s, hidden window
 * or not. Now each period has one interval, shared, and it stops while the window is hidden; on showing again every subscriber
 * hears the time once at once. A component mounted between two ticks sees the last tick, at most one period behind.
 */
type Beat = { at: number; subs: Set<() => void>; timer: ReturnType<typeof setInterval> | null };
const beats = new Map<number, Beat>();

const beatFor = (every: number): Beat => {
  let b = beats.get(every);
  if (!b) beats.set(every, (b = { at: Date.now(), subs: new Set(), timer: null }));
  return b;
};

const beat = (b: Beat) => {
  b.at = Date.now();
  for (const f of b.subs) f();
};

let watching = false;
function watchVisibility(): void {
  if (watching || typeof document === "undefined") return;
  watching = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    for (const b of beats.values()) if (b.subs.size) beat(b);
  });
}

/** Subscribe to a period's ticks; the first subscriber starts its timer, the last one stops it. */
export function subscribeClock(every: number, f: () => void): () => void {
  const b = beatFor(every);
  watchVisibility();
  if (!b.subs.size) {
    // Only a time older than a period is brought up to date: resetting it on every first subscriber changed the snapshot, and a
    // lone subscriber re-rendered, resubscribed and reset it again.
    if (Date.now() - b.at >= every) b.at = Date.now();
    b.timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      beat(b);
    }, every);
  }
  b.subs.add(f);
  return () => {
    b.subs.delete(f);
    if (!b.subs.size && b.timer) {
      clearInterval(b.timer);
      b.timer = null;
    }
  };
}

/** The time as of the period's last tick, in ms. Stable between ticks, so a component redraws only when one comes. */
export const clockAt = (every: number): number => beatFor(every).at;

/** The current time, updated every `every` ms while the window is shown. */
export function useNow(every: number): number {
  return useSyncExternalStore(...hooksFor(every));
}

// One subscribe and one snapshot function per period, the same on every render: a new subscribe each render had React unsubscribe
// and subscribe again on each one, stopping and restarting the period's timer whenever its caller was the only one.
const hooks = new Map<number, [(f: () => void) => () => void, () => number]>();
function hooksFor(every: number): [(f: () => void) => () => void, () => number] {
  let h = hooks.get(every);
  if (!h) hooks.set(every, (h = [(f) => subscribeClock(every, f), () => clockAt(every)]));
  return h;
}
