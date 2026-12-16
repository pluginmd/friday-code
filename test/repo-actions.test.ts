import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { readActions, writeActions } from "../src/runner/repo-actions.js";

/** The shared actions file on disk (runner/repo-actions.ts): read where the project is, made on a save, never through a link. */
const tmp = () => realpathSync(mkdtempSync(path.join(tmpdir(), "friday-actions-")));
const repo = (files: Record<string, string> = {}) => {
  const dir = tmp();
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  for (const [f, t] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), t);
  }
  return dir;
};
const good = JSON.stringify({ version: 1, actions: [{ name: "Test", command: "npm test" }] });

test("no file: nothing, and what the project has to make one from", async () => {
  const dir = repo({ "package.json": '{"scripts":{"test":"vitest"}}', Makefile: "build:\n\tx\n", "pnpm-lock.yaml": "" });
  const r = await readActions(path.join(dir));
  assert.equal(r.text, null);
  assert.equal(r.file, path.join(dir, ".friday", "actions.json"));
  assert.deepEqual(r.raw?.files, ["pnpm-lock.yaml"]);
  assert.match(r.raw?.pkg ?? "", /vitest/);
  assert.match(r.raw?.makefile ?? "", /build:/);
  assert.equal(r.raw?.justfile, "");
});

test("a save makes the folder and the file, and it reads back, from a folder inside the project too", async () => {
  const dir = repo({ "src/a.ts": "x" });
  const w = await writeActions(path.join(dir, "src"), good);
  assert.equal(w.file, path.join(dir, ".friday", "actions.json"));
  assert.equal(readFileSync(w.file, "utf8"), `${good}\n`);
  const r = await readActions(dir);
  assert.equal(r.text, `${good}\n`);
  assert.equal(r.raw, undefined);
});

test("a worktree that has its own copy of the file is read from there, else from the main folder", async () => {
  const main = repo();
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one"], { cwd: main });
  const wt = path.join(tmp(), "wt");
  execFileSync("git", ["worktree", "add", "-q", "-b", "feat", wt], { cwd: main });
  await writeActions(main, good);
  // The worktree has none: the main folder's is read.
  assert.equal((await readActions(wt)).text, `${good}\n`);
  // It gets its own (an agent changed it on its branch): that one wins.
  mkdirSync(path.join(wt, ".friday"));
  writeFileSync(path.join(wt, ".friday", "actions.json"), JSON.stringify({ actions: [{ name: "Own", command: "x" }] }));
  assert.match((await readActions(wt)).text ?? "", /Own/);
  assert.match((await readActions(main)).text ?? "", /Test/);
});

test("a save that isn't a file anything could read is refused, with why", async () => {
  const dir = repo();
  await assert.rejects(writeActions(dir, "{ nope"), /isn't valid JSON/);
  await assert.rejects(writeActions(dir, "{}"), /no "actions" list/);
  await assert.rejects(writeActions(dir, 5), /Send the file's text/);
  await assert.rejects(writeActions(dir, "x".repeat(100_001)), /at most/);
  // A list with a bad action in it is the person's to fix on screen: it is saved.
  await writeActions(dir, JSON.stringify({ actions: [{ command: "x" }] }));
});

test("a link where the file or its folder should be is refused, read or written", async () => {
  const secret = path.join(tmp(), "key.txt");
  writeFileSync(secret, "PRIVATE");
  const a = repo();
  mkdirSync(path.join(a, ".friday"));
  symlinkSync(secret, path.join(a, ".friday", "actions.json"));
  await assert.rejects(readActions(a), /is a link/);
  await assert.rejects(writeActions(a, good), /is a link/);
  const b = repo();
  symlinkSync(tmp(), path.join(b, ".friday"));
  await assert.rejects(writeActions(b, good), /is a link/);
  assert.equal(readFileSync(secret, "utf8"), "PRIVATE");
});

test("saves to one file go one at a time and the last one wins", async () => {
  const dir = repo();
  const texts = Array.from({ length: 6 }, (_, i) => JSON.stringify({ actions: [{ name: `A${i}`, command: "x" }] }));
  await Promise.all(texts.map((t) => writeActions(dir, t)));
  assert.equal((await readActions(dir)).text, `${texts.at(-1)}\n`);
});
