// The session feed's speed budget (test/speed-budget.test.ts) measures a feed that draws. On 2026-12-14 every draw of it threw
// (run-line.tsx FoundSteps iterated `el.children`, which test/fake-dom.ts has not), so the feed drew one element, each "new event"
// cost ~220 ms of React unwinding the error, and the budget still passed: 1 element is under its 5,000. These hold the feed to
// drawing, without an error, so the budget measures the feed again (a new event at 1,000 events: ~220 ms → ~13 ms here).
import assert from "node:assert/strict";
import { test } from "node:test";

test("the session feed draws a long log and each new event without an error, and the run sketch's steps wait for a find", async (t) => {
  process.env.NODE_ENV = "production";
  (globalThis as Record<string, unknown>).IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  const { container } = await import("./fake-dom.js");
  const { feedLog } = await import("./feed-page.js");
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { flushSync } = await import("react-dom");
  const { Activity } = await import("../src/client/Activity.js");
  const { FoundSteps } = await import("../src/client/run-line.js");
  const { project } = await import("../src/session/projection.js");
  const SID = "s-client-perf";
  const ada = { id: "u1", name: "Ada" };
  const uncaught: string[] = [];
  const caught: string[] = [];
  const el = container();
  const root = createRoot(el as never, {
    onUncaughtError: (e: unknown) => void uncaught.push(String((e as Error)?.message ?? e)),
    onCaughtError: (e: unknown) => void caught.push(String((e as Error)?.message ?? e)),
  } as never);
  t.after(() => root.unmount());
  const draw = async (events: ReturnType<typeof feedLog>) => {
    flushSync(() => root.render(React.createElement(Activity, { plan: "pro", connections: [], state: project(SID, events), me: { ...ada, role: "owner" }, events, streams: {}, send: async () => ({ ok: true }), sid: SID, invite: "inv", notify: () => {}, identity: ada } as never)));
    await new Promise((r) => setTimeout(r, 0));
  };
  const nodes = (n: { childNodes: unknown[] }): number => 1 + n.childNodes.reduce<number>((a, c) => a + nodes(c as never), 0);

  const log = feedLog(1_010);
  await draw(log.slice(0, 1_000));
  for (let at = 1_001; at <= 1_010; at++) await draw(log.slice(0, at));
  if (caught.length) t.diagnostic(`caught by a boundary (a second copy of React on this machine reads as one): ${[...new Set(caught)].join("; ")}`);
  assert.deepEqual([...new Set(uncaught)], [], "The feed threw while drawing: every draw then unwinds an error, and the speed budget measures nothing");
  const drawn = nodes(el as never);
  // ~2,200 elements measured: the newest part of the feed (Activity.tsx FEED_WINDOW). An empty or crashed feed is 1.
  assert.ok(drawn > 500, `The 1,000-event feed drew ${drawn} elements: it drew next to nothing, so test/speed-budget.test.ts would time an empty feed`);

  // FoundSteps: each group hidden until a find reaches it, in the browser's DOM and the tests' alike.
  const box = container();
  const r2 = createRoot(box as never);
  t.after(() => r2.unmount());
  flushSync(() => r2.render(React.createElement(FoundSteps, { groups: [{ key: "a", steps: [{ verb: "Read", target: "a.ts" }] }, { key: "b", steps: [{ verb: "Edit", target: "b.ts" }] }], onFound: () => {} })));
  const groups = (box.childNodes[0] as unknown as { childNodes: { getAttribute: (k: string) => string | null }[] }).childNodes;
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((g) => g.getAttribute("hidden")), ["until-found", "until-found"]);
});
