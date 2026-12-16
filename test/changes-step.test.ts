// The Changes panel's one big button (changes-step.ts): what it says at each point from changed files to a merged pull request.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checksLine, primaryOf, type PrimaryInput } from "../src/client/changes-step.js";

const base: PrimaryInput = { staged: 0, agentFiles: 0, changed: 0, upstream: true, ahead: 0, behind: 0, origin: true, github: true, onDefault: false, prOpen: false, conflicted: 0, pr: null, mergeHere: true };
const say = (p: Partial<PrimaryInput>) => primaryOf({ ...base, ...p });
const open = (pr: Partial<NonNullable<PrimaryInput["pr"]>>, more: Partial<PrimaryInput> = {}) => say({ prOpen: true, pr: { state: "open", draft: false, checks: "passing", mergeable: true, ...pr }, ...more });

test("changed files: Commit N files, then Push, then Create PR", () => {
  assert.equal(say({ agentFiles: 5, changed: 5 }).label, "Commit 5 files");
  assert.equal(say({ staged: 1, changed: 3 }).label, "Commit 1 staged");
  assert.equal(say({ ahead: 2 }).label, "Push 2");
  assert.equal(say({ upstream: false }).label, "Publish branch");
  const pr = say({});
  assert.equal(pr.kind, "pr");
  assert.equal(pr.label, "Create PR");
});

test("nothing to do on main, or with no GitHub", () => {
  assert.equal(say({ onDefault: true }).kind, "none");
  assert.equal(say({ github: false }).waiting, true);
});

test("an open pull request: checks running wait, failing are fixed, passing merge", () => {
  const running = open({ checks: "pending" });
  assert.deepEqual([running.kind, running.waiting], ["checks", true]);
  assert.equal(open({ checks: "failing" }).kind, "fix-checks");
  const green = open({ checks: "passing" });
  assert.deepEqual([green.kind, green.label, green.waiting], ["merge-pr", "Merge", false]);
  assert.equal(open({ checks: "none" }).kind, "merge-pr", "no checks configured: nothing to wait for");
});

test("merging stays on GitHub when Friday does not hold the pull request", () => {
  const p = open({}, { mergeHere: false });
  assert.deepEqual([p.kind, p.label], ["open-pr", "Merge on GitHub"]);
});

test("an open pull request not read yet is viewed, not a dead Commit", () => {
  const p = say({ prOpen: true });
  assert.deepEqual([p.kind, p.label, p.waiting], ["open-pr", "View pull request", false]);
});

test("conflicts and drafts are opened, not merged", () => {
  assert.equal(open({ mergeable: false }).kind, "open-pr");
  assert.equal(open({ draft: true }).kind, "open-pr");
});

test("more to commit or push comes before the pull request's own steps", () => {
  assert.equal(open({}, { agentFiles: 1, changed: 1 }).kind, "commit-files");
  assert.equal(open({}, { ahead: 1 }).kind, "push");
});

test("merged and closed end it", () => {
  assert.deepEqual([open({ state: "merged" }).kind, open({ state: "merged" }).waiting], ["merged", true]);
  assert.equal(open({ state: "closed" }).waiting, true);
});

test("the line over the button", () => {
  assert.equal(checksLine(8, 12, "pending"), "8/12 checks");
  assert.equal(checksLine(12, 12, "passing"), "12/12 checks passed");
  // Ten finished, one of them failed: said as the one, never "10/12 checks failed".
  assert.equal(checksLine(10, 12, "failing", 1), "1/12 checks failed");
  assert.equal(checksLine(12, 12, "failing", 3), "3/12 checks failed");
  assert.equal(checksLine(10, 12, "failing"), "Checks failed");
  assert.equal(checksLine(0, 0, "none"), "No checks");
});

import { commitSet, tick } from "../src/client/changes-step.js";

test("which rows are ticked: staged, else the agent's, else all", () => {
  const s = { staged: [] as string[], unstaged: ["src/a.ts", "b.ts"], untracked: ["c.ts"], conflicted: 0 };
  assert.deepEqual([...commitSet(s, ["a.ts"]).paths], ["src/a.ts"]);
  assert.equal(commitSet(s, ["a.ts"]).kind, "files");
  assert.deepEqual([...commitSet(s, []).paths].sort(), ["b.ts", "c.ts", "src/a.ts"]);
  assert.deepEqual([...commitSet({ ...s, staged: ["b.ts"], unstaged: ["a.ts"] }, ["a.ts"]).paths], ["b.ts"]);
  assert.equal(commitSet({ ...s, conflicted: 1 }, []).kind, null);
});

test("ticking: a stage by itself, or the chosen set staged", () => {
  const staged = commitSet({ staged: ["b.ts"], unstaged: ["a.ts"], untracked: [], conflicted: 0 }, []);
  assert.deepEqual(tick(staged, "a.ts", true), { stage: ["a.ts"], unstage: [] });
  assert.deepEqual(tick(staged, "b.ts", false), { stage: [], unstage: ["b.ts"] });
  const implied = commitSet({ staged: [], unstaged: ["a.ts", "b.ts"], untracked: [], conflicted: 0 }, []);
  assert.deepEqual(tick(implied, "a.ts", false), { stage: ["b.ts"], unstage: [] });
});
