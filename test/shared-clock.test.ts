// The shared clock behind every `useNow`: one timer per period however many rows ask, none while the window is hidden.
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";

type Listener = () => void;
let hidden = false;
const onVisibility: Listener[] = [];
const fakeDocument = {
  get hidden() {
    return hidden;
  },
  get visibilityState() {
    return hidden ? "hidden" : "visible";
  },
  addEventListener: (type: string, f: Listener) => type === "visibilitychange" && onVisibility.push(f),
  removeEventListener: () => {},
};

const { subscribeClock, clockAt } = await import("../src/client/shared-clock.js");

let made = 0;
beforeEach(() => {
  hidden = false;
  made = 0;
  (globalThis as { document?: unknown }).document = fakeDocument;
  mock.timers.enable({ apis: ["setInterval"] });
  // Count the timers the clock starts (wrapping the mocked one).
  const mocked = globalThis.setInterval;
  globalThis.setInterval = ((f: () => void, ms: number) => {
    made++;
    return mocked(f, ms);
  }) as typeof setInterval;
});
afterEach(() => {
  mock.timers.reset();
  delete (globalThis as { document?: unknown }).document;
});

test("two hundred rows asking for the same period share one timer", () => {
  const seen = new Array<number>(200).fill(0);
  const undo = seen.map((_, i) => subscribeClock(30_000, () => seen[i]!++));
  assert.equal(made, 1, "one interval for the 30 s period");
  mock.timers.tick(30_000);
  assert.ok(seen.every((n) => n === 1), "each row heard the tick once");
  undo.forEach((u) => u());
});

test("a different period starts its own timer, and the last unsubscribe stops it", () => {
  let n = 0;
  const a = subscribeClock(1_000, () => n++);
  const b = subscribeClock(5_000, () => {});
  assert.equal(made, 2);
  mock.timers.tick(1_000);
  assert.equal(n, 1);
  a();
  mock.timers.tick(5_000);
  mock.timers.tick(1_000);
  assert.equal(n, 1, "nothing ticks once no one is listening");
  b();
});

test("nothing ticks while the window is hidden; showing it again tells everyone at once", () => {
  let n = 0;
  const off = subscribeClock(30_000, () => n++);
  hidden = true;
  mock.timers.tick(90_000);
  assert.equal(n, 0, "no ticks while hidden");
  hidden = false;
  onVisibility.forEach((f) => f());
  assert.equal(n, 1, "back in view: each subscriber hears the time once");
  off();
});

test("a lone subscriber that subscribes again within a period keeps the same time (no render loop)", () => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
  const off = subscribeClock(60_000, () => {});
  const at = clockAt(60_000);
  off();
  mock.timers.tick(5_000);
  const again = subscribeClock(60_000, () => {});
  assert.equal(clockAt(60_000), at, "the snapshot is unchanged, so React has nothing to redraw");
  again();
});
