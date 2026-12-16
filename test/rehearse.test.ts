// The checks research, recommendation 2: the finished linked threads merged in a hidden copy and checked as each one finishes, so
// Bring together finds the whole already checked; a break that comes only together is pinned on the thread that brought it in.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { combinedVerdict, rehearse, togetherBranch, workIn } from "../src/thread-combine.js";

const g = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

async function repo() {
  const root = await mkdtemp(path.join(tmpdir(), "rehearse-"));
  process.env.FRIDAY_WORKTREES = path.join(root, "wt");
  const main = path.join(root, "main");
  execFileSync("git", ["init", "-q", "-b", "main", main]);
  await writeFile(path.join(main, "a.js"), "export const a = 1;\n");
  g(main, "add", "-A");
  g(main, "commit", "-qm", "base");
  const thread = (name: string) => {
    const dir = path.join(root, name);
    g(main, "worktree", "add", "-q", "-b", name, dir);
    return dir;
  };
  return { main, thread };
}

test("finished threads merge and are checked once per tree; Bring together finds the pass; uncommitted work counts, and the thread's copy is untouched", async () => {
  const { main, thread } = await repo();
  const one = thread("one");
  const two = thread("two");
  await writeFile(path.join(one, "b.js"), "export const b = 2;\n");
  g(one, "add", "-A");
  g(one, "commit", "-qm", "b");
  await writeFile(path.join(two, "c.js"), "export const c = 3;\n"); // left uncommitted
  const seen: string[] = [];
  const run = async (dir: string) => (seen.push([existsSync(path.join(dir, "b.js")), existsSync(path.join(dir, "c.js"))].join()), { ok: true, note: "2 tests" });
  const r = await rehearse(main, [{ title: "One", cwd: one }, { title: "Two", cwd: two }], run);
  assert.equal(r.ok, true);
  assert.deepEqual(seen, ["true,true"], "both threads' work, the uncommitted too, in the merged copy");
  assert.match(g(two, "status", "--porcelain"), /\?\? c\.js/, "the thread's own copy is left as it was");
  const again = await rehearse(main, [{ title: "One", cwd: one }, { title: "Two", cwd: two }], run);
  assert.ok(again.ok && again.cached, "the same tree isn't checked twice");
  assert.equal(seen.length, 1);
  assert.deepEqual(combinedVerdict(main, r.ok ? r.tree : ""), { ok: true, note: "2 tests" });
  assert.equal(await readFile(path.join(main, "a.js"), "utf8"), "export const a = 1;\n", "the target's own folder is never touched");
});

test("a failure that comes only once the last thread is in is pinned on it; a conflict names the file and the thread", async () => {
  const { main, thread } = await repo();
  const one = thread("one");
  const two = thread("two");
  await writeFile(path.join(one, "b.js"), "export const b = 2;\n");
  await writeFile(path.join(two, "c.js"), "export const c = 3;\n");
  const run = async (dir: string) => (existsSync(path.join(dir, "c.js")) && existsSync(path.join(dir, "b.js")) ? { ok: false, note: "npm test failed", out: "boom" } : { ok: true, note: "ok" });
  assert.equal((await rehearse(main, [{ title: "One", cwd: one }], run)).ok, true);
  const r = await rehearse(main, [{ title: "One", cwd: one }, { title: "Two", cwd: two }], run);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.culprit, "Two");
  const three = thread("three");
  await writeFile(path.join(three, "b.js"), "export const b = 99;\n");
  const c = await rehearse(main, [{ title: "One", cwd: one }, { title: "Three", cwd: three }], async () => ({ ok: true, note: "ok" }));
  assert.equal(!c.ok && c.conflict, "b.js");
  assert.equal(!c.ok && c.culprit, "Three");
});

// The running merged branch (Arun, 2026-12-15: "Keep a running merged branch of finished threads ... never touch yours"): merged only,
// never checked (the one big check is Bring together's), kept on friday/<branch>-together, the person's branch where it was.
test("merged only: the finished threads are kept on friday/<branch>-together, nothing runs, and the person's branch doesn't move", async () => {
  const { main, thread } = await repo();
  const one = thread("one");
  const two = thread("two");
  await writeFile(path.join(one, "b.js"), "export const b = 2;\n");
  await writeFile(path.join(two, "c.js"), "export const c = 3;\n");
  const head = g(main, "rev-parse", "HEAD");
  const r = await rehearse(main, [{ title: "One", cwd: one }, { title: "Two", cwd: two }], null);
  assert.equal(r.ok, true);
  assert.equal(r.branch, "friday/main-together");
  assert.deepEqual(g(main, "ls-tree", "--name-only", "friday/main-together").split("\n").sort(), ["a.js", "b.js", "c.js"]);
  assert.equal(g(main, "rev-parse", "HEAD"), head, "the person's branch is where it was");
  assert.equal(g(main, "merge-base", "HEAD", "friday/main-together"), head, "off the person's own HEAD: one merge brings it in");
  // A later thread that conflicts: the branch keeps what merged cleanly before it.
  const three = thread("three");
  await writeFile(path.join(three, "b.js"), "export const b = 'other';\n");
  const c = await rehearse(main, [{ title: "One", cwd: one }, { title: "Two", cwd: two }, { title: "Three", cwd: three }], null);
  assert.equal(c.ok, false);
  assert.equal(c.branch, "friday/main-together");
  assert.match(g(main, "show", "friday/main-together:b.js"), /b = 2/);
  assert.equal(togetherBranch("HEAD"), null);
  assert.equal(togetherBranch("friday/thread-x"), "friday/thread-x-together");
});

// Closing a thread from its parent (manage_threads close) only once nothing would be lost.
test("a thread's work is in only once merging it would change nothing; a squashed Bring together counts, test leftovers don't", async () => {
  const { main, thread } = await repo();
  const one = thread("one");
  assert.deepEqual(await workIn(one, main), { in: true }, "it changed nothing");
  await writeFile(path.join(one, "b.js"), "export const b = 2;\n");
  g(one, "add", "-A");
  g(one, "commit", "-qm", "b");
  const out = await workIn(one, main);
  assert.equal(out.in, false);
  assert.match(out.why ?? "", /1 file not in yours: b\.js/);
  // Brought in squashed (Bring together's one commit), and a test run's leftovers in the thread's copy.
  await writeFile(path.join(main, "b.js"), "export const b = 2;\n");
  g(main, "add", "-A");
  g(main, "commit", "-qm", "together");
  await mkdir(path.join(one, "test-results"), { recursive: true });
  await writeFile(path.join(one, "test-results", "x.txt"), "trace\n");
  assert.deepEqual(await workIn(one, main), { in: true });
  // Built on after it came in: the same file changed again on yours still counts it in, so the thread can close.
  await writeFile(path.join(main, "b.js"), "export const b = 3;\n");
  g(main, "add", "-A");
  g(main, "commit", "-qm", "later");
  assert.deepEqual(await workIn(one, main), { in: true });
  // Something new and uncommitted is work.
  await writeFile(path.join(one, "d.js"), "export const d = 4;\n");
  assert.equal((await workIn(one, main)).in, false);
});
