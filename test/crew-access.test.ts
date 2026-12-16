// Auto and Full access (crew-access.ts; the approved modes mock, Arun 2026-12-12).
import assert from "node:assert/strict";
import test from "node:test";
import { accessAnswer, cleanOwnRules, cleanUnlocked, mergesPr, rulesNote } from "../src/crew-access.js";

test("Auto asks past its trust; Full access never asks, held only by its locked rules", () => {
  assert.equal(accessAnswer({}, "outside"), null);
  assert.equal(accessAnswer({ trust: ["outside"] }, "outside"), "yes");
  assert.equal(accessAnswer({ access: "full" }, "outside"), "yes");
  assert.equal(accessAnswer({ access: "full" }, "computer"), "yes");
  assert.equal(accessAnswer({ access: "full" }, "ship", ["git push origin feature"]), "yes");
  for (const g of ["money", "keys", "delete"] as const) {
    assert.equal(accessAnswer({ access: "full" }, g), "no", g);
    assert.equal(accessAnswer({ access: "full", unlocked: [g] }, g), "yes", g);
  }
  // A pull request's merge waits for its checks, unless that rule is unlocked.
  assert.equal(accessAnswer({ access: "full" }, "ship", ["gh pr merge 12 --squash"]), "checks");
  assert.equal(accessAnswer({ access: "full", unlocked: ["checks"] }, "ship", ["gh pr merge 12"]), "yes");
  assert.equal(mergesPr(["Click “Squash and merge” on github.com in Chrome"]), true);
  // A sign-in and the person's own "ask me" rule are always theirs.
  assert.equal(accessAnswer({ access: "full" }, "takeover"), null);
  assert.equal(accessAnswer({ access: "full" }, "rule"), null);
});

test("rules as sent are cleaned, and the mate is told them", () => {
  assert.deepEqual(cleanUnlocked(["money", "money", "outside", 3, "checks"]), ["money", "checks"]);
  assert.deepEqual(cleanOwnRules(["  Don't touch   the deploy scripts ", "", "Don't touch the deploy scripts", 5]), ["Don't touch the deploy scripts"]);
  assert.equal(cleanOwnRules(Array.from({ length: 20 }, (_, i) => `r${i}`)).length, 12);
  assert.equal(rulesNote({}), null);
  assert.match(rulesNote({ ownRules: ["No Fridays"] })!, /"No Fridays"/);
  const full = rulesNote({ access: "full", unlocked: ["money"], ownRules: ["No Fridays"] })!;
  assert.match(full, /Full access/);
  assert.match(full, /May spend money/);
  assert.match(full, /Merges only when checks pass/);
  assert.match(full, /"No Fridays"/);
});
