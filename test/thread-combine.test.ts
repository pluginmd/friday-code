// Threads brought together as one commit, against real repositories made for the test (thread-combine.ts; Arun, 2026-12-12, the
// thread mocks): each thread's work committed in its own worktree if it wasn't, merged in order in a fresh worktree, a real
// conflict put to the opener's agent and settled, the checks run, nothing on the opener's branch until Commit, then one commit
// with a line per thread, which Undo takes back. Also what is pure: a split cleaned, the message, a conflict in the card's lines.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { CombineView } from "../src/thread-split.js";

const scratch = await mkdtemp(path.join(tmpdir(), "friday-combine-test-"));
process.env.FRIDAY_WORKTREES = path.join(scratch, "worktrees");
const { ThreadCombine } = await import("../src/thread-combine.js");
const { cleanSplit, commitMessage, conflictLines, firstConflict, hasMarkers, numstat, relabel, settledLines } = await import("../src/thread-split.js");
after(() => rm(scratch, { recursive: true, force: true, maxRetries: 5 }));

const g = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
let n = 0;
/** A repository with cart.js and a test script, and a worktree for each thread off it, as Friday gives each thread its copy. */
async function project(check = "console.log('# pass 3')") {
  const dir = path.join(scratch, `repo-${++n}`);
  execFileSync("git", ["init", "-q", "-b", "checkout", dir]);
  g(dir, "config", "user.email", "t@x");
  g(dir, "config", "user.name", "T");
  g(dir, "config", "core.autocrlf", "false");
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "x", private: true, scripts: { test: "node check.mjs" } }));
  await writeFile(path.join(dir, "check.mjs"), check);
  await writeFile(path.join(dir, "cart.js"), "export function total(items, cur) {\n  const total = sum(items)\n  return total\n}\n");
  g(dir, "add", "-A");
  g(dir, "commit", "-qm", "start");
  const thread = (name: string) => {
    const wt = path.join(scratch, `wt-${n}-${name}`);
    g(dir, "worktree", "add", "-q", "-b", `mc/${name}`, wt);
    return wt;
  };
  return { dir, thread };
}
async function until(views: CombineView[], ok: (v: CombineView) => boolean): Promise<CombineView> {
  for (let i = 0; i < 400; i++) {
    const v = views.at(-1);
    if (v && ok(v)) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`never got there: ${JSON.stringify(views.at(-1))}`);
}

test("a split is cleaned: names and tasks kept, a line for the card made from the task when none was given, four at most", () => {
  assert.equal(cleanSplit("x"), null);
  assert.equal(cleanSplit([{ title: "", task: "x" }]), null);
  const s = cleanSplit([{ title: " Rates ", task: "Fetch and cache exchange rates. Then more." }, { title: "Picker", task: "x", does: "Picker in the header" }, 1, {}, { title: "c", task: "c" }, { title: "d", task: "d" }]);
  assert.deepEqual(s!.map((t) => [t.title, t.does]), [["Rates", "Fetch and cache exchange rates"], ["Picker", "Picker in the header"], ["c", "c"], ["d", "d"]]);
  assert.equal(cleanSplit(Array.from({ length: 9 }, (_, i) => ({ title: `t${i}`, task: "x" })))!.length, 4);
});

test("the commit message: the opener's title, then a line per thread", () => {
  assert.equal(commitMessage("Add multi-currency to checkout", [{ title: "Rates", does: "Fetch and cache exchange rates" }, { title: "Totals" }]), "Add multi-currency to checkout\n\n- Rates: fetch and cache exchange rates\n- Totals\n");
});

test("a conflict said in the card's lines: each side by its thread, then what it became", () => {
  const text = "a\n<<<<<<< HEAD\n  x = 1\n=======\n  x = 2\n>>>>>>> mc/totals\nz\n";
  assert.ok(hasMarkers(text));
  assert.ok(!hasMarkers("a\n==\nb"));
  const c = firstConflict(text)!;
  assert.equal(c.line, 2);
  assert.deepEqual(c.ours, ["  x = 1"]);
  assert.deepEqual(c.theirs, ["  x = 2"]);
  assert.deepEqual(settledLines("a\n  x = 3\nz\n", c), ["  x = 3"]);
  assert.deepEqual(conflictLines(c, ["  x = 3"], "Rates", "Totals"), [
    { sign: "-", text: "  x = 1", from: "Rates" },
    { sign: "-", text: "  x = 2", from: "Totals" },
    { sign: "+", text: "  x = 3", from: "Both" },
  ]);
  assert.match(relabel(text, "Rates", "Totals"), /<<<<<<< Rates\n[\s\S]*>>>>>>> Totals/);
  assert.deepEqual(numstat("4\t2\ta.js\n-\t-\tb.png\n"), { files: 2, add: 4, del: 2 });
});

test("three threads, one a real conflict the agent settles: checks run, nothing lands until Commit, then one commit, and Undo", async () => {
  const { dir, thread } = await project();
  const rates = thread("rates");
  const picker = thread("picker");
  const totals = thread("totals");
  // Rates commits its own work; Picker and Totals leave theirs uncommitted, as agents often do.
  await writeFile(path.join(rates, "cart.js"), "export function total(items, cur) {\n  const total = sum(items) * rate(cur)\n  return total\n}\n");
  await writeFile(path.join(rates, "rates.js"), "export const rate = () => 1\n");
  g(rates, "add", "-A");
  g(rates, "commit", "-qm", "rates");
  await writeFile(path.join(picker, "picker.js"), "export const picker = 1\n");
  await writeFile(path.join(totals, "cart.js"), "export function total(items, cur) {\n  const total = round(sum(items), 2)\n  return total\n}\n");
  const views: CombineView[] = [];
  const asked: { file: string; text: string; ours: string; theirs: string; path: string; hunks: number }[] = [];
  const c = new ThreadCombine({ show: async (_sid, v) => void views.push(v), ask: async (_sid, q) => void asked.push(q) });
  const before = g(dir, "rev-parse", "HEAD");
  const r = await c.start("s1", {
    target: dir,
    title: "Add multi-currency to checkout",
    threads: [
      { sid: "a", title: "Rates", does: "Fetch and cache exchange rates", cwd: rates },
      { sid: "b", title: "Currency picker", cwd: picker },
      { sid: "c", title: "Totals", cwd: totals },
    ],
    split: "sp1",
  });
  assert.ok(r.ok);
  const settling = await until(views, (v) => v.state === "settling");
  assert.deepEqual(settling.steps.map((s) => s.mark), ["done", "done", "run", "wait", "wait"]);
  assert.equal(settling.steps[2]!.note, "Conflict in cart.js · fixing");
  assert.equal(settling.steps[0]!.thread!.branch, "mc/rates");
  assert.equal(settling.steps[0]!.files, 2);
  assert.equal(asked[0]!.file, "cart.js");
  assert.equal(asked[0]!.ours, "Rates");
  // Only the clash, numbered as in the file, not the whole file; where the merged copy is, to read the rest.
  assert.match(asked[0]!.text, /^1 {2}export function total\(items, cur\) \{\n2 {2}<<<<<<< Rates\n3 {4}const total = sum\(items\) \* rate\(cur\)\n4 {2}=======\n5 {4}const total = round\(sum\(items\), 2\)\n6 {2}>>>>>>> Totals/);
  assert.equal(asked[0]!.hunks, 1);
  assert.ok(asked[0]!.path.endsWith(`${path.sep}cart.js`));
  // Committed where the agent left it, on its own branch.
  assert.equal(g(picker, "status", "--porcelain"), "");
  assert.equal(c.settle("s1", "cart.js", "<<<<<<< x\n", "w").ok, false, "markers refused");
  assert.equal(c.settle("s1", "other.js", "x", "w").ok, false, "the wrong file refused");
  assert.ok(c.settle("s1", "cart.js", "export function total(items, cur) {\n  const total = round(sum(items) * rate(cur), 2)\n  return total\n}\n", "Kept the rate from Rates and the rounding from Totals.").ok);
  const ready = await until(views, (v) => v.state === "ready");
  assert.equal(ready.steps.at(-2)!.mark, "done");
  assert.match(ready.steps.at(-2)!.note!, /^3 tests · \d+s$/);
  assert.equal(ready.steps.at(-1)!.note, "Waiting on you");
  assert.deepEqual(ready.conflicts[0]!.lines, [
    { sign: "-", text: "  const total = sum(items) * rate(cur)", from: "Rates" },
    { sign: "-", text: "  const total = round(sum(items), 2)", from: "Totals" },
    { sign: "+", text: "  const total = round(sum(items) * rate(cur), 2)", from: "Both" },
  ]);
  assert.equal(ready.conflicts[0]!.why, "Kept the rate from Rates and the rounding from Totals.");
  assert.equal(ready.message, "Add multi-currency to checkout\n\n- Rates: fetch and cache exchange rates\n- Currency picker\n- Totals\n");
  assert.equal(g(dir, "rev-parse", "HEAD"), before, "nothing on the opener's branch before Commit");
  assert.equal((await c.act("s1", "recheck")).ok, false);
  assert.ok((await c.act("s1", "commit", "Multi-currency checkout\n\n- Rates\n- Currency picker\n- Totals\n")).ok);
  const done = await until(views, (v) => v.state === "done");
  assert.equal(g(dir, "rev-list", "--count", `${before}..HEAD`), "1", "one commit");
  assert.equal(g(dir, "log", "-1", "--format=%B"), "Multi-currency checkout\n\n- Rates\n- Currency picker\n- Totals");
  assert.equal(done.sha, g(dir, "rev-parse", "HEAD"));
  assert.equal(done.files, 3, "cart.js, rates.js and picker.js");
  assert.match(await readFile(path.join(dir, "cart.js"), "utf8"), /round\(sum\(items\) \* rate\(cur\), 2\)/);
  assert.ok(existsSync(path.join(dir, "picker.js")));
  assert.equal(g(dir, "worktree", "list").split("\n").filter((l) => l.includes(`${path.sep}worktrees${path.sep}combine-`)).length, 0, "its worktree removed");
  assert.ok((await c.act("s1", "undo")).ok);
  await until(views, (v) => v.state === "undone");
  assert.equal(g(dir, "rev-parse", "HEAD"), before);
});

test("checks that fail stop it and ask: nothing is committed, Run checks again and Stop", async () => {
  const { dir, thread } = await project("process.exit(1)");
  const a = thread("a");
  await writeFile(path.join(a, "a.js"), "1\n");
  const views: CombineView[] = [];
  const c = new ThreadCombine({ show: async (_s, v) => void views.push(v), ask: async () => {} });
  const before = g(dir, "rev-parse", "HEAD");
  assert.ok((await c.start("s2", { target: dir, title: "T", threads: [{ sid: "a", title: "A", cwd: a }] })).ok);
  const failed = await until(views, (v) => v.state === "failed");
  assert.equal(failed.steps.at(-2)!.mark, "fail");
  assert.equal(failed.steps.at(-2)!.note, "npm test failed");
  assert.equal((await c.act("s2", "commit")).ok, false, "no commit while the checks fail");
  assert.ok((await c.act("s2", "recheck")).ok);
  await until(views, (v) => v.state === "failed" && views.filter((x) => x.state === "checking").length >= 2);
  assert.ok((await c.act("s2", "stop")).ok);
  await until(views, (v) => v.state === "stopped");
  assert.equal(g(dir, "rev-parse", "HEAD"), before);
  // A second one can start once the first has finished.
  assert.ok((await c.start("s2", { target: dir, title: "T", threads: [{ sid: "a", title: "A", cwd: a }] })).ok);
  await until(views, (v) => v.state === "failed" && v.id !== failed.id);
  await c.act("s2", "stop");
});

test("brought together by Friday (auto): no checks or review of Friday's, it commits by itself, and the opener's agent is told to check it", async () => {
  // Arun, 2026-12-15: "you will handle bringing them automatically no longer waiting on user"; 2026-12-16: "can we have friday not run
  // checks but instead the stuff being brought is checked by the parent thread".
  // A project whose tests fail: Friday's own Bring together doesn't run them, so it still lands, and the agent checks.
  const { dir, thread } = await project("process.exit(1)");
  const a = thread("auto-a");
  await writeFile(path.join(a, "a.js"), "1\n");
  const views: CombineView[] = [];
  const told: string[] = [];
  const landed: { sha: string; branch: string; titles: string[]; files: number }[] = [];
  let reviewed = 0;
  const c = new ThreadCombine({ show: async (_s, v) => void views.push(v), ask: async () => {}, stuck: async (_s, t) => void told.push(t), review: async () => (reviewed++, { name: "R", mustFix: ["x"] }), landed: async (_s, x) => void landed.push(x) });
  const before = g(dir, "rev-parse", "HEAD");
  assert.ok((await c.start("s5", { target: dir, title: "Auto", threads: [{ sid: "a", title: "A", cwd: a }], auto: true })).ok);
  const done = await until(views, (v) => v.state === "done");
  assert.equal(g(dir, "rev-list", "--count", `${before}..HEAD`), "1", "one commit, nobody pressed Commit");
  assert.equal(done.sha, g(dir, "rev-parse", "HEAD"));
  assert.ok(!views.some((v) => v.state === "checking" || v.steps.some((x) => x.kind === "checks" || x.kind === "review")), "no checks or review row, none run");
  assert.equal(reviewed, 0, "no review");
  assert.ok(!views.some((v) => v.steps.some((x) => x.note === "Waiting on you")), "never waits on the person");
  assert.equal(told.length, 0, "nothing stuck");
  assert.deepEqual(landed, [{ sha: done.sha!, branch: done.branch, titles: ["A"], files: 1 }], "the opener's agent is told what landed, to check it");
});

test("a person's Bring together still runs the checks and waits on Commit, and isn't handed to the agent", async () => {
  const bad = await project("process.exit(1)");
  const b = bad.thread("person-b");
  await writeFile(path.join(b, "b.js"), "1\n");
  const views: CombineView[] = [];
  const landed: string[] = [];
  const c = new ThreadCombine({ show: async (_s, v) => void views.push(v), ask: async () => {}, landed: async (_s, x) => void landed.push(x.sha) });
  const was = g(bad.dir, "rev-parse", "HEAD");
  assert.ok((await c.start("s6", { target: bad.dir, title: "Mine", threads: [{ sid: "b", title: "B", cwd: b }] })).ok);
  const failed = await until(views, (v) => v.state === "failed");
  assert.match(failed.error ?? "", /checks failed on the merged work/);
  assert.equal(g(bad.dir, "rev-parse", "HEAD"), was, "nothing committed");
  assert.deepEqual(landed, []);
  await c.act("s6", "stop");
});

test("Ship when green: Friday's own Bring together commits, opens a pull request and hands it to Friday to watch; off, or a person's Commit, opens none", async () => {
  // Arun, 2026-12-16: "after threads are brought together, one check runs, a PR opens, and Friday fixes CI failures itself. Merging stays your button."
  const { dir, thread } = await project();
  const a = thread("ship-a");
  await writeFile(path.join(a, "a.js"), "1\n");
  const views: CombineView[] = [];
  const opened: string[] = [];
  const watched: string[] = [];
  const deps = (ship: boolean) => ({ show: async (_s: string, v: CombineView) => void views.push(v), ask: async () => {}, ship: async () => ship, openPr: async (_c: string, title: string) => (opened.push(title), "https://github.com/o/r/pull/7"), watch: async (_s: string, url: string) => {
    // Handed over only once the session shows it done with its pull request: that's how the watch finds it (sessionPr).
    const last = views.at(-1);
    assert.ok(last?.state === "done" && last.prUrl === url, `watched before it was shown: ${last?.state} ${last?.prUrl}`);
    watched.push(url);
    return true;
  } });
  const c = new ThreadCombine(deps(true));
  assert.ok((await c.start("s7", { target: dir, title: "Ship it", threads: [{ sid: "a", title: "A", cwd: a }], auto: true })).ok);
  const done = await until(views, (v) => v.state === "done" && !!v.prUrl);
  assert.deepEqual([opened, watched, done.prUrl, done.shipping], [["Ship it"], ["https://github.com/o/r/pull/7"], "https://github.com/o/r/pull/7", true]);
  // Switched off: committed, no pull request.
  const b = thread("ship-b");
  await writeFile(path.join(b, "b.js"), "1\n");
  const c2 = new ThreadCombine(deps(false));
  assert.ok((await c2.start("s8", { target: dir, title: "Not shipped", threads: [{ sid: "b", title: "B", cwd: b }], auto: true })).ok);
  const plain = await until(views, (v) => v.state === "done" && v.message.startsWith("Not shipped"));
  assert.equal(plain.prUrl, undefined);
  assert.deepEqual(opened, ["Ship it"]);
  // The session's own pull request from then on: the side panel, the chat and seeing it through all find it.
  const { sessionPr } = await import("../src/session/projection.js");
  const ev = (seq: number, view: CombineView) => ({ seq, ts: seq, actor: { id: "friday", name: "Friday", kind: "system" }, lane: "main", body: { type: "split.combine", view } }) as never;
  assert.equal(sessionPr([ev(1, { ...done, prUrl: undefined } as CombineView), ev(2, done)])?.url, "https://github.com/o/r/pull/7");
  assert.equal(sessionPr([ev(1, { ...done, state: "ready" } as CombineView)]), null, "not before it's done");
});

test("refused plainly: no threads, a folder that isn't a repository, one already going", async () => {
  const c = new ThreadCombine({ show: async () => {}, ask: async () => {} });
  assert.deepEqual(await c.start("x", { target: scratch, title: "T", threads: [] }), { ok: false, error: "There are no threads to bring together." });
  const r = await c.start("x", { target: scratch, title: "T", threads: [{ sid: "a", title: "A", cwd: scratch }] });
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /isn't a git repository/);
});

/**
 * Audit 2026-12-13, P1-5: a key or .env a thread left was committed with its work, the commit skipped the repository's hooks,
 * a project with no checks read "Checks pass", and a combine Friday was restarted in the middle of stayed "Merging" for good.
 */
test("a thread's .env and keys stay out of the commit, no checks reads as none, and the repository's commit hook has its say", { skip: process.platform === "win32" }, async () => {
  const { dir, thread } = await project();
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "x", private: true }));
  g(dir, "commit", "-qam", "no checks");
  const flag = path.join(scratch, `hook-${n}`);
  const hook = path.join(g(dir, "rev-parse", "--path-format=absolute", "--git-common-dir"), "hooks", "pre-commit");
  await mkdir(path.dirname(hook), { recursive: true });
  await writeFile(hook, `#!/bin/sh\nif [ -f "${flag}" ]; then echo "lint found 2 problems" >&2; exit 1; fi\nexit 0\n`);
  await chmod(hook, 0o755);
  const a = thread("a");
  await writeFile(path.join(a, "a.js"), "1\n");
  await writeFile(path.join(a, "notes.md"), "plan\n");
  await writeFile(path.join(a, ".env"), "API_KEY=x\n");
  await mkdir(path.join(a, "keys"));
  await writeFile(path.join(a, "keys", "id_rsa"), "x\n");
  const views: CombineView[] = [];
  const c = new ThreadCombine({ show: async (_s, v) => void views.push(v), ask: async () => {} });
  const before = g(dir, "rev-parse", "HEAD");
  assert.ok((await c.start("s3", { target: dir, title: "T", threads: [{ sid: "a", title: "A", cwd: a }] })).ok);
  const ready = await until(views, (v) => v.state === "ready");
  assert.equal(ready.steps.at(-2)!.mark, "skip", "nothing ran, so not a pass");
  assert.equal(ready.steps.at(-2)!.note, "None found");
  assert.deepEqual(ready.skipped?.sort(), ["A: .env", "A: keys/id_rsa"]);
  assert.match(g(a, "status", "--porcelain"), /\?\? \.env/, "left where the agent made it, untracked");
  // The hook refuses: said on the card, nothing on the branch, and it waits again.
  await writeFile(flag, "");
  assert.ok((await c.act("s3", "commit")).ok);
  const refused = await until(views, (v) => v.state === "ready" && !!v.error);
  assert.match(refused.error!, /commit hook stopped it: .*lint found 2 problems/);
  assert.equal(g(dir, "rev-parse", "HEAD"), before);
  await rm(flag);
  assert.ok((await c.act("s3", "commit")).ok);
  await until(views, (v) => v.state === "done");
  assert.deepEqual(g(dir, "show", "--name-only", "--format=", "HEAD").split("\n").sort(), ["a.js", "notes.md"]);
});

test("a combine Friday was restarted in the middle of ends plainly when touched, and its copy goes", async () => {
  const { dir, thread } = await project();
  const a = thread("a");
  await writeFile(path.join(a, "a.js"), "1\n");
  const views: CombineView[] = [];
  const show = async (_s: string, v: CombineView) => void views.push(v);
  const first = new ThreadCombine({ show, ask: async () => {} });
  assert.ok((await first.start("s4", { target: dir, title: "T", threads: [{ sid: "a", title: "A", cwd: a }] })).ok);
  const ready = await until(views, (v) => v.state === "ready");
  const copies = () => readdir(process.env.FRIDAY_WORKTREES!).then((ns) => ns.filter((x) => x.endsWith(`-${ready.id}`)));
  assert.equal((await copies()).length, 1);
  // Friday starts again: a new ThreadCombine, the card still in the session's log.
  const again = new ThreadCombine({ show, ask: async () => {}, last: async () => structuredClone(views.at(-1)!) });
  assert.equal(again.current("s4"), null);
  assert.ok((await again.act("s4", "stop")).ok);
  const ended = views.at(-1)!;
  assert.equal(ended.state, "error");
  assert.match(ended.error!, /restarted while this ran, so nothing was committed/);
  assert.equal(ended.steps.at(-1)!.mark, "fail");
  assert.deepEqual(await copies(), [], "its copy taken away");
  assert.equal((await again.act("s4", "stop")).ok, false, "said once");
  await first.act("s4", "stop");
});

/** Arun, 2026-12-15: the group's header read "Bringing together…" while a thread still worked, from a merge card no Friday was running. */
test("live: where a merge stands for the group's header, and a card a restart left mid-way ends the first time it is read", async () => {
  const { dir, thread } = await project();
  const a = thread("a");
  await writeFile(path.join(a, "a.js"), "1\n");
  const views: CombineView[] = [];
  const show = async (_s: string, v: CombineView) => void views.push(v);
  const first = new ThreadCombine({ show, ask: async () => {} });
  assert.equal(await first.live("s5"), null, "nothing going");
  assert.ok((await first.start("s5", { target: dir, title: "T", threads: [{ sid: "a", title: "A", cwd: a }] })).ok);
  await until(views, (v) => v.state === "ready");
  assert.deepEqual(await first.live("s5"), { state: "ready", merged: 1, of: 1 });
  // Friday starts again with the card at Ready in the log: read once, it is ended, and the header has nothing going.
  const again = new ThreadCombine({ show, ask: async () => {}, last: async () => structuredClone(views.at(-1)!) });
  const before = views.length;
  assert.equal(await again.live("s5"), null);
  assert.equal(views.length, before + 1, "the card said to have ended");
  assert.equal(views.at(-1)!.state, "error");
  assert.equal(await again.live("s5"), null);
  assert.equal(views.length, before + 1, "read once, not on every read");
  await first.act("s5", "stop");
  assert.equal(await first.live("s5"), null, "a stopped merge isn't going");
});

test("a thread that changed nothing isn't merged: its row says so, and none with changes means nothing to bring in, check or commit", async () => {
  // Arun, 2026-12-16, of "Merged Pi monitor · 0 files", then checks and a commit for none: "everything needs to be actually correct".
  const { dir, thread } = await project();
  const a = thread("a");
  const quiet = thread("quiet");
  await writeFile(path.join(a, "a.js"), "1\n");
  const views: CombineView[] = [];
  const c = new ThreadCombine({ show: async (_s, v) => void views.push(v), ask: async () => {} });
  assert.ok((await c.start("s-empty", { target: dir, title: "T", threads: [{ sid: "q", title: "Pi monitor", cwd: quiet }, { sid: "a", title: "A", cwd: a }] })).ok);
  const ready = await until(views, (v) => v.state === "ready");
  const rows = ready.steps.filter((s) => s.kind === "merge");
  assert.deepEqual(rows.map((s) => [s.thread?.title, s.mark]), [["Pi monitor", "skip"], ["A", "done"]]);
  assert.equal(rows[0]!.files, undefined, "no 0 files line for the thread that changed nothing");
  assert.equal(rows[1]!.files, 1);
  await c.act("s-empty", "stop");
  await until(views, (v) => v.state === "stopped");

  // Neither changed anything: nothing merged, checked or committed, and the branch is as it was.
  const before = g(dir, "rev-parse", "HEAD");
  const quiet2 = thread("quiet2");
  const views2: CombineView[] = [];
  const c2 = new ThreadCombine({ show: async (_s, v) => void views2.push(v), ask: async () => {} });
  assert.ok((await c2.start("s-none", { target: dir, title: "T", threads: [{ sid: "q", title: "Pi monitor", cwd: quiet }, { sid: "q2", title: "Pentest box", cwd: quiet2 }] })).ok);
  const empty = await until(views2, (v) => v.state === "empty");
  assert.ok(empty.steps.every((s) => s.mark === "skip"), JSON.stringify(empty.steps));
  assert.ok(!views2.some((v) => v.state === "checking" || v.state === "committing"), "no checks run and no commit tried for nothing");
  assert.equal(g(dir, "rev-parse", "HEAD"), before);
  assert.equal(c2.current("s-none")?.state, "empty");
  assert.ok((await c2.start("s-none", { target: dir, title: "T", threads: [{ sid: "a", title: "A", cwd: a }] })).ok, "a finished one makes way for the next");
  await until(views2, (v) => v.state === "ready");
  await c2.act("s-none", "stop");
});

test("a clash two threads both carry is asked once: kept by side, the second settled the same way by itself", async () => {
  const { dir, thread } = await project();
  const a = thread("a");
  const b = thread("b");
  const c = thread("c");
  await writeFile(path.join(a, "cart.js"), "export function total(items, cur) {\n  const total = sum(items) * 2\n  return total\n}\n");
  // B and C were cut from one copy, so both carry the same older line.
  for (const t of [b, c]) await writeFile(path.join(t, "cart.js"), "export function total(items, cur) {\n  const total = sum(items) * 3\n  return total\n}\n");
  await writeFile(path.join(c, "c.js"), "1\n");
  const views: CombineView[] = [];
  const asked: { file: string; hunks: number }[] = [];
  const combine = new ThreadCombine({ show: async (_s, v) => void views.push(v), ask: async (_s, q) => void asked.push(q) });
  assert.ok((await combine.start("s9", { target: dir, title: "Totals", threads: [{ sid: "a", title: "A", cwd: a }, { sid: "b", title: "B", cwd: b }, { sid: "c", title: "C", cwd: c }], split: "sp9" })).ok);
  await until(views, (v) => v.state === "settling");
  assert.equal(combine.settle("s9", "cart.js", "", "w").ok, false, "neither keep nor content refused");
  assert.ok(combine.settle("s9", "cart.js", "", "Kept A's doubling; B carried an older line.", "ours").ok);
  const ready = await until(views, (v) => v.state === "ready");
  assert.equal(asked.length, 1, "C's same clash isn't asked again");
  assert.equal(ready.conflicts.length, 2);
  assert.deepEqual(ready.conflicts.map((x) => x.why), ["Kept A's doubling; B carried an older line.", "Kept A's doubling; B carried an older line."]);
  assert.ok((await combine.act("s9", "commit", "Totals")).ok);
  await until(views, (v) => v.state === "done");
  assert.match(await readFile(path.join(dir, "cart.js"), "utf8"), /sum\(items\) \* 2/);
  assert.ok(existsSync(path.join(dir, "c.js")));
});

test("the person's pick from the card over the box settles a clash; whichever of them and the agent comes first wins, the other is told", async () => {
  const { dir, thread } = await project();
  const a = thread("pa");
  const b = thread("pb");
  await writeFile(path.join(a, "cart.js"), "export function total(items, cur) {\n  const total = sum(items) * 2\n  return total\n}\n");
  await writeFile(path.join(b, "cart.js"), "export function total(items, cur) {\n  const total = sum(items) * 3\n  return total\n}\n");
  const views: CombineView[] = [];
  const combine = new ThreadCombine({ show: async (_s, v) => void views.push(v), ask: async () => {} });
  assert.ok((await combine.start("sp", { target: dir, title: "Totals", threads: [{ sid: "a", title: "A", cwd: a }, { sid: "b", title: "B", cwd: b }] })).ok);
  const settling = await until(views, (v) => v.state === "settling");
  // The card's words: where, how many places, and whose sides.
  assert.deepEqual([settling.conflicts[0]!.file, settling.conflicts[0]!.places, settling.conflicts[0]!.ours, settling.conflicts[0]!.theirs], ["cart.js", 1, "A", "B"]);
  assert.equal(combine.settle("sp", "cart.js", "", "", undefined, "person", 0).ok, false, "a person's press says a side");
  assert.equal(combine.settle("sp", "cart.js", "", "", "theirs", "person", 3).ok, false, "a clash not the one waiting");
  assert.ok(combine.settle("sp", "cart.js", "", "", "theirs", "person", 0).ok);
  // The agent, a moment later: already settled, and how.
  const late = combine.settle("sp", "cart.js", "", "Kept A's.", "ours");
  assert.deepEqual(late, { ok: false, error: "That clash in cart.js is already settled: You kept B's side." });
  const ready = await until(views, (v) => v.state === "ready");
  assert.equal(ready.conflicts[0]!.why, "You kept B's side.");
  assert.equal(combine.settle("sp", "cart.js", "", "", "ours", "person", 0).ok, false, "pressed again once settled");
  assert.ok((await combine.act("sp", "commit", "Totals")).ok);
  await until(views, (v) => v.state === "done");
  assert.match(await readFile(path.join(dir, "cart.js"), "utf8"), /sum\(items\) \* 3/);

  // The agent first: the person's press is the one told.
  const { dir: dir2, thread: thread2 } = await project();
  const c = thread2("qa");
  const d = thread2("qb");
  await writeFile(path.join(c, "cart.js"), "export function total(items, cur) {\n  const total = sum(items) * 2\n  return total\n}\n");
  await writeFile(path.join(d, "cart.js"), "export function total(items, cur) {\n  const total = sum(items) * 3\n  return total\n}\n");
  const views2: CombineView[] = [];
  const c2 = new ThreadCombine({ show: async (_s, v) => void views2.push(v), ask: async () => {} });
  assert.ok((await c2.start("sq", { target: dir2, title: "Totals", threads: [{ sid: "c", title: "C", cwd: c }, { sid: "d", title: "D", cwd: d }] })).ok);
  await until(views2, (v) => v.state === "settling");
  assert.ok(c2.settle("sq", "cart.js", "", "Kept C's doubling.", "ours").ok);
  assert.deepEqual(c2.settle("sq", "cart.js", "", "", "both", "person", 0), { ok: false, error: "That clash in cart.js is already settled: Kept C's doubling." });
  await until(views2, (v) => v.state === "ready");
  await c2.act("sq", "stop");
});
