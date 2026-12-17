import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isMachineRun, MachineTimeline } from "../src/client/MachineTimeline.js";
import type { UiCard } from "../src/gen-ui-model.js";

const run = (detail: string) => ({ title: "Ran on MacM4", when: "Done", detail });
const card: UiCard = {
  kind: "timeline", title: "On MacM4", note: "Done",
  events: [
    run("/Users/sample/.friday/worktrees/edge · /Users/sample/.friday/worktrees/site"),
    run("stopped 2026-12-16T23:51:39Z · v20.12.2"),
    run("2 files changed, 137 insertions(+), 20 deletions(-) ·  >"),
  ],
};

test("machine summaries keep the output and handle older cards without timings", () => {
  assert.ok(isMachineRun("machines-123", card));
  const html = renderToStaticMarkup(createElement(MachineTimeline, { card }));
  for (const text of ["3 of 3", "Worktrees", "worktrees/edge", "Stopped", "v20.12.2", "+137 insertions", "−20 deletions"]) assert.ok(html.includes(text), text);
  assert.equal(html.match(/<details>/g)?.length, 3);
  assert.ok(!html.includes("mt-duration"));
});

test("ordinary timelines and mixed computers keep their original titles", () => {
  assert.ok(!isMachineRun("week", card));
  assert.ok(!isMachineRun("machines-123", { ...card, events: [...card.events!, { when: "Done", title: "Ran on dev" }] }));
});

test("failed commands keep their exit status, elapsed time and escaped output", () => {
  const events = [{ title: "Ran on MacM4: exit 127", when: "Failed", tag: "125 ms", detail: "<unknown>" }];
  const html = renderToStaticMarkup(createElement(MachineTimeline, { card: { ...card, events } }));
  for (const text of ["1 failed", "exit 127", "125 ms", "&lt;unknown&gt;"]) assert.ok(html.includes(text), text);
});
