// The status line over a working turn shows the agent's thought as a headline that fits one line (Arun, 2026-12-18: "how can we
// design this better so it doesnt get cutoff"): no "I'm", no reason clause, cut at a whole word.
import assert from "node:assert/strict";
import test from "node:test";
import { headlineOf } from "../src/client/thought-headline.js";

test("drops I'm and the reason after since", () => {
  assert.equal(headlineOf("I'm checking whether the device type has host and mac fields, since the pairing code reads both."), "Checking whether the device type has host and mac fields");
});

test("drops other openers and reason clauses", () => {
  assert.equal(headlineOf("Now I'm reading the router because the 404 comes from there."), "Reading the router");
  assert.equal(headlineOf("I am updating the tests, so they match the new copy."), "Updating the tests");
  assert.equal(headlineOf("Let me look at app.ts, which owns the route."), "Look at app.ts");
  assert.equal(headlineOf("I'll run the unit tests to make sure nothing broke."), "Run the unit tests");
});

test("the stand-in's thought and a line already cut upstream", () => {
  assert.equal(headlineOf("I should look at format.js to see how the totals are rounded"), "Look at format.js");
  assert.equal(headlineOf("I'm checking whether the device type has host and mac fields, since the pairi…"), "Checking whether the device type has host and mac fields");
});

test("keeps the first sentence only", () => {
  assert.equal(headlineOf("Found the bug. It was in the cache key."), "Found the bug");
  assert.equal(headlineOf("Reading config.ts: the port is set twice"), "Reading config.ts");
});

test("keeps file names and versions whole", () => {
  assert.equal(headlineOf("Checking src/app.ts v1.2 now"), "Checking src/app.ts v1.2 now");
});

test("a long headline is cut at a whole word", () => {
  const h = headlineOf("Comparing every route handler in the server against the list of routes the client calls to find the missing one");
  assert.ok(h.length <= 73, h);
  assert.ok(h.endsWith("…"));
  assert.ok(!/\s…$/.test(h));
  assert.ok("Comparing every route handler in the server against the list of routes the client calls".startsWith(h.slice(0, -1)));
});

test("plain or empty text is left alone", () => {
  assert.equal(headlineOf(""), "");
  assert.equal(headlineOf("Thinking"), "Thinking");
  assert.equal(headlineOf("  i'm   checking   it  "), "Checking it");
});

test("never empties a thought that is only a reason", () => {
  assert.equal(headlineOf("Because the build failed."), "Because the build failed");
});
