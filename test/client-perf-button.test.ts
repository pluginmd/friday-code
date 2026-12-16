// The kit Button (components/affect/button.tsx) glides to a new width when its label or icon changes. It read its width after every
// render to have the old one ready, and that read (getBoundingClientRect) forced a style and layout pass in every commit, for every
// button on the page: in a session streaming tool cards, 41% of the page's script time and ~560 ms of style a 3 s trace
// (e2e/local-perf-stress.spec.ts "stress c", CPU x4, 2026-12-14; 51 ms after). It reads the page's layout only when its content changed.
import assert from "node:assert/strict";
import { test } from "node:test";

test("a kit button reads the page's layout only when its label or icon changes, not on every redraw", async (t) => {
  const { container } = await import("./fake-dom.js");
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { flushSync } = await import("react-dom");
  const { Button } = await import("../src/client/components/affect/button.js");
  (globalThis as Record<string, unknown>).matchMedia ??= () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  const proto = Object.getPrototypeOf(container()) as { getBoundingClientRect?: () => unknown };
  const had = proto.getBoundingClientRect;
  let reads = 0;
  proto.getBoundingClientRect = () => (reads++, { x: 0, y: 0, top: 0, left: 0, right: 80, bottom: 24, width: 80, height: 24 });
  t.after(() => void (proto.getBoundingClientRect = had));

  const root = createRoot(container() as never);
  t.after(() => root.unmount());
  const draw = (label: string, n: number) => flushSync(() => root.render(React.createElement("div", { "data-n": n }, React.createElement(Button, { variant: "secondary" }, label))));
  draw("Copy", 0);
  const first = reads;
  for (let i = 1; i <= 20; i++) draw("Copy", i);
  assert.equal(reads - first, 0, `20 redraws with the same label read the layout ${reads - first} times: each forces a style and layout pass in the commit`);
  draw("Copied", 21);
  assert.equal(reads - first, 1, "a new label reads the new width once, to glide to it");
});
