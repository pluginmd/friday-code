// What an agent is shown and sends back for a conflict while threads are brought together, and a file found by the end of its
// path (Arun, 2026-12-16: four whole-file settles filled the context; "merge-settle.ts" opened as "This file isn't there").
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { conflictExcerpt, hunkKey, keepSide, parseConflicts, settledHunks } from "../src/merge-settle.js";
import { locate } from "../src/runner/repo-read.js";
import { whereItIs } from "../src/client/Tree.js";

const FILE = ["a", "b", "c", "d", "<<<<<<< A", "x = 1", "=======", "x = 2", ">>>>>>> B", "e", "f", "g", "h", "i", "j", "k", "l", "<<<<<<< A", "y = 1", "=======", "y = 2", ">>>>>>> B", "m"].join("\n");

test("the excerpt: each conflict with three lines around it, numbered as in the file, the far-off lines left out", () => {
  const out = conflictExcerpt(FILE);
  assert.match(out, /^ 2 {2}b\n 3 {2}c\n 4 {2}d\n 5 {2}<<<<<<< A\n/);
  assert.match(out, /12 {2}g\n {3}…\n15 {2}j\n/);
  assert.ok(!out.includes(" 1  a"));
  assert.ok(out.trimEnd().endsWith("23  m"));
  assert.match(conflictExcerpt(FILE, 3, 40), /… \(more conflicts: read the file for the rest\)$/);
});

test("keep by side, and what a settled file holds where each conflict was", () => {
  const c = parseConflicts(FILE)!;
  assert.equal(keepSide(c, "ours").split("\n").filter((l) => /^[xy] =/.test(l)).join(","), "x = 1,y = 1");
  assert.equal(keepSide(c, "theirs").split("\n").filter((l) => /^[xy] =/.test(l)).join(","), "x = 2,y = 2");
  assert.equal(keepSide(c, "both").split("\n").filter((l) => /^[xy] =/.test(l)).join(","), "x = 1,x = 2,y = 1,y = 2");
  const blended = keepSide(c, "ours").replace("x = 1", "x = 3\nx2 = 0");
  assert.deepEqual(settledHunks(c, blended), [["x = 3", "x2 = 0"], ["y = 1"]]);
  assert.equal(settledHunks(c, blended.replace("h", "H")), null, "changed beyond the conflicts: nothing taken from it");
  assert.notEqual(hunkKey(c.hunks[0]!), hunkKey(c.hunks[1]!));
});

const scratch = await mkdtemp(path.join(tmpdir(), "locate-"));
after(() => rm(scratch, { recursive: true, force: true }));

test("a file named by the end of its path is found, nearest the top first; the panel reads where", async () => {
  const g = (...a: string[]) => execFileSync("git", a, { cwd: scratch });
  g("init", "-q");
  await mkdir(path.join(scratch, "src", "deep"), { recursive: true });
  await writeFile(path.join(scratch, "src", "merge-settle.ts"), "1");
  await writeFile(path.join(scratch, "src", "deep", "merge-settle.ts"), "2");
  await writeFile(path.join(scratch, ".gitignore"), "out/\n");
  await mkdir(path.join(scratch, "out"));
  await writeFile(path.join(scratch, "out", "merge-settle.ts"), "3");
  assert.deepEqual(await locate(scratch, "merge-settle.ts"), ["src/merge-settle.ts", "src/deep/merge-settle.ts"]);
  assert.deepEqual(await locate(scratch, "deep/merge-settle.ts"), ["src/deep/merge-settle.ts"]);
  assert.deepEqual(await locate(scratch, "../merge-settle.ts"), []);
  assert.deepEqual(await locate(scratch, "nope.ts"), []);
  assert.equal(whereItIs("There's no file at merge-settle.ts; it is at src/merge-settle.ts. (Also: src/deep/merge-settle.ts.)"), "src/merge-settle.ts");
  assert.equal(whereItIs("There's no file at a.ts; it is at src/a.ts."), "src/a.ts");
  assert.equal(whereItIs("There's no file at a.ts."), null);
});
