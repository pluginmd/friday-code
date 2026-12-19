// Disk space (Arun, 2026-12-05: "we need to really optimize for storage and disk space"): every dependency folder git ignores is
// linked into a lane's copy, not only the top's node_modules; an idle lane's copy is parked (its folder gone, its branch kept) and
// comes back as it was; a project folder Friday made that nothing was put in goes to the trash; an automation with no folder keeps
// one folder for all its runs. All in a home of its own.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os, { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const home = mkdtempSync(path.join(tmpdir(), "friday-disk-tidy-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.FRIDAY_HOME = path.join(home, ".friday");
process.env.FRIDAY_WORKTREES = path.join(home, ".friday", "worktrees");
process.env.FRIDAY_STACKS = path.join(home, ".friday", "stacks.json");
process.env.CLAUDE_CONFIG_DIR = path.join(home, ".claude");
// As on Windows: os.devNull is \\.\nul there, which Git for Windows won't open as a path (emptyProject hashed it, CI v0.4.11).
Object.defineProperty(os, "devNull", { value: "\\\\.\\nul" });
syncBuiltinESMExports();
const { addWorktree, dropWorktree, parkLane, parkedLane, restoreLane, relinkDeps } = await import("../src/runner/git.js");
const { emptyProject, measure, retireCopy, retireProject, tidy } = await import("../src/runner/storage.js");
const { keptProject, projectFolder } = await import("../src/runner/local-api.js");

test.after(() => rmSync(home, { recursive: true, force: true }));

const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8" }).trim();
const isLink = (p: string) => existsSync(p) && lstatSync(p).isSymbolicLink();

/** A monorepo: its own node_modules at the top, in server/, packages/web/ and three down, a Python environment, and a build folder. */
function monorepo(name: string): string {
  const repo = path.join(home, "code", name);
  for (const d of ["node_modules/x", "server/node_modules/express", "packages/web/node_modules/react", "a/b/c/node_modules/deep", "a/b/c/d/node_modules/too-deep", "dist/node_modules/built", "tools/.venv/bin"]) mkdirSync(path.join(repo, d), { recursive: true });
  writeFileSync(path.join(repo, "server", "node_modules", "express", "index.js"), "x".repeat(1000));
  writeFileSync(path.join(repo, ".gitignore"), "node_modules/\n.venv/\ndist/\n.env\n");
  for (const f of ["server/index.js", "packages/web/index.js", "a/b/c/index.js", "a/b/c/d/index.js", "tools/run.py"]) writeFileSync(path.join(repo, f), "1\n");
  writeFileSync(path.join(repo, ".env"), "PORT=3000\nKEY=secret\n");
  git(repo, "init", "-q", "-b", "main");
  // Files read back as written: Windows runners check out with CRLF (core.autocrlf), git's doing, not the park's.
  git(repo, "config", "core.autocrlf", "false");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  return repo;
}

test("a lane's copy links every ignored dependency folder, three levels down, never one in an ignored folder", async () => {
  const repo = monorepo("links");
  const lane = await addWorktree(repo, "links");
  for (const d of ["node_modules", "server/node_modules", "packages/web/node_modules", "a/b/c/node_modules", "tools/.venv"]) assert.ok(isLink(path.join(lane.path, d)), `${d} linked`);
  assert.ok(!existsSync(path.join(lane.path, "a/b/c/d/node_modules")), "four down is past the walk");
  assert.ok(!existsSync(path.join(lane.path, "dist")), "an ignored folder isn't gone into");
  assert.equal(readFileSync(path.join(lane.path, "server/node_modules/express/index.js"), "utf8").length, 1000);
  // Nothing for an agent to commit: the links are in the repository's exclude list.
  assert.equal(git(lane.path, "status", "--porcelain"), "");
  // Taken away, the copy's links go as links: the folder's own dependencies are all still there.
  assert.ok(await dropWorktree(lane.path, true));
  assert.ok(existsSync(path.join(repo, "server/node_modules/express/index.js")));
  assert.ok(existsSync(path.join(repo, "a/b/c/node_modules/deep")));
});

test("a copy reattached gets the links it is missing; a real install there is left alone", async () => {
  const repo = monorepo("relink");
  const lane = await addWorktree(repo, "relink");
  // As a copy made before nested links: one real install, one missing.
  rmSync(path.join(lane.path, "server/node_modules"));
  mkdirSync(path.join(lane.path, "server/node_modules/own"), { recursive: true });
  rmSync(path.join(lane.path, "packages/web/node_modules"));
  const made = await relinkDeps(lane.path);
  assert.deepEqual(made, ["packages/web/node_modules"]);
  assert.ok(!isLink(path.join(lane.path, "server/node_modules")));
  assert.ok(existsSync(path.join(lane.path, "server/node_modules/own")));
});

test("park then restore: the folder goes, the branch keeps its commits, and it comes back as it was", async () => {
  const repo = monorepo("park");
  const lane = await addWorktree(repo, "park");
  writeFileSync(path.join(lane.path, "work.txt"), "done\n");
  git(lane.path, "add", ".");
  git(lane.path, "commit", "-qm", "the agent's work");
  const head = git(lane.path, "rev-parse", "HEAD");
  // Its own .env, changed in the copy: on no branch, so the park keeps it.
  writeFileSync(path.join(lane.path, ".env"), "PORT=4100\nKEY=secret\nADDED=1\n");
  assert.equal(await parkLane(lane.path, 123), "parked");
  assert.ok(!existsSync(lane.path), "folder gone");
  assert.equal(git(repo, "rev-parse", lane.branch), head, "branch kept with its commit");
  assert.ok(existsSync(path.join(repo, "server/node_modules/express/index.js")), "the folder's dependencies untouched");
  const rec = await parkedLane(lane.path);
  assert.equal(rec?.branch, lane.branch);
  assert.equal(rec?.bytes, 123);
  const back = await restoreLane(lane.path);
  assert.equal(back, lane.path);
  assert.equal(git(lane.path, "rev-parse", "HEAD"), head);
  assert.equal(readFileSync(path.join(lane.path, "work.txt"), "utf8"), "done\n");
  assert.equal(readFileSync(path.join(lane.path, ".env"), "utf8"), "PORT=4100\nKEY=secret\nADDED=1\n");
  assert.ok(isLink(path.join(lane.path, "server/node_modules")));
  assert.equal(git(lane.path, "status", "--porcelain"), "");
  assert.equal(await parkedLane(lane.path), null, "record gone once it is back");
  // Just brought back: not parked again straight away.
  assert.notEqual(await parkLane(lane.path), "parked");
});

// Never lose work when cleaning up (2026-12-18): parking used to refuse a copy with anything uncommitted, so it stayed on disk for
// good; now its work is saved on a ref first and put back when it returns, byte for byte, and nothing ignored rides along.
test("a dirty lane is parked with its work saved on a ref, and restoring puts every change and new file back", async () => {
  const repo = monorepo("dirty");
  const lane = await addWorktree(repo, "changed");
  writeFileSync(path.join(lane.path, "server/index.js"), "2\n");
  writeFileSync(path.join(lane.path, "new.txt"), "wip\n");
  mkdirSync(path.join(lane.path, "notes/deep"), { recursive: true });
  writeFileSync(path.join(lane.path, "notes/deep/idea.md"), "keep me\n");
  rmSync(path.join(lane.path, "tools/run.py"));
  writeFileSync(path.join(lane.path, "packages/web/index.js"), "staged\n");
  git(lane.path, "add", "packages/web/index.js");
  const head = git(lane.path, "rev-parse", "HEAD");
  assert.equal(await parkLane(lane.path), "parked");
  assert.ok(!existsSync(lane.path), "folder gone");
  const rec = await parkedLane(lane.path);
  assert.ok(rec?.saved, "the park says where its work is");
  assert.match(rec!.saved!.ref, /^refs\/friday\/saved\/links-|^refs\/friday\/saved\//);
  assert.equal(git(repo, "rev-parse", `${rec!.saved!.sha}^`), head, "saved on top of the copy's own HEAD");
  const listed = git(repo, "ls-tree", "-r", "--name-only", rec!.saved!.sha).split("\n");
  assert.ok(listed.includes("new.txt") && listed.includes("notes/deep/idea.md"), "new files are in it");
  assert.ok(!listed.includes("tools/run.py"), "a deleted file stays deleted");
  assert.ok(!listed.some((f) => f.includes("node_modules")) && !listed.includes(".env"), "no dependency link, nothing ignored");
  assert.equal(await restoreLane(lane.path), lane.path);
  assert.equal(readFileSync(path.join(lane.path, "server/index.js"), "utf8"), "2\n");
  assert.equal(readFileSync(path.join(lane.path, "new.txt"), "utf8"), "wip\n");
  assert.equal(readFileSync(path.join(lane.path, "notes/deep/idea.md"), "utf8"), "keep me\n");
  assert.equal(readFileSync(path.join(lane.path, "packages/web/index.js"), "utf8"), "staged\n");
  assert.ok(!existsSync(path.join(lane.path, "tools/run.py")));
  assert.equal(git(lane.path, "rev-parse", "HEAD"), head, "HEAD where it was; the work uncommitted again");
  // Everything unstaged again (git() trims the output's first space, so each line is compared trimmed).
  const st = git(lane.path, "status", "--porcelain", "--untracked-files=all").split("\n").map((l) => l.trim()).sort();
  assert.deepEqual(st, ["?? new.txt", "?? notes/deep/idea.md", "D tools/run.py", "M packages/web/index.js", "M server/index.js"]);
  assert.equal(git(repo, "for-each-ref", "refs/friday/saved/"), "", "the ref goes once the work is back");
});

test("a copy removed with uncommitted work, or with commits on no branch, keeps them on a ref and gets them back", async () => {
  const repo = monorepo("removed");
  const lane = await addWorktree(repo, "removed");
  writeFileSync(path.join(lane.path, "half.txt"), "half done\n");
  assert.ok(await dropWorktree(lane.path, true), "a forced removal still goes");
  assert.ok(!existsSync(lane.path));
  assert.match(git(repo, "for-each-ref", "--format=%(refname)", "refs/friday/saved/"), /refs\/friday\/saved\/removed-[0-9a-f]{8}\/\d+/);
  assert.equal(await restoreLane(lane.path, repo), lane.path);
  assert.equal(readFileSync(path.join(lane.path, "half.txt"), "utf8"), "half done\n");
  assert.equal(git(lane.path, "status", "--porcelain"), "?? half.txt");
  // Commits on no branch: still reachable from the saved ref once the folder is gone.
  const loose = await addWorktree(repo, "loose");
  git(loose.path, "checkout", "-q", "--detach");
  writeFileSync(path.join(loose.path, "c.txt"), "c\n");
  git(loose.path, "add", ".");
  git(loose.path, "commit", "-qm", "on no branch");
  const sha = git(loose.path, "rev-parse", "HEAD");
  assert.ok(await dropWorktree(loose.path, true));
  assert.ok(git(repo, "for-each-ref", "--format=%(objectname)", "refs/friday/saved/").split("\n").includes(sha), "the commit is kept by a ref");
  // Friday's own scratch copies save nothing.
  const scratch = await addWorktree(repo, "scratch");
  writeFileSync(path.join(scratch.path, "tmp.txt"), "x\n");
  const before = git(repo, "for-each-ref", "refs/friday/saved/");
  assert.ok(await dropWorktree(scratch.path, true, { save: false }));
  assert.equal(git(repo, "for-each-ref", "refs/friday/saved/"), before);
});

test("a copy put in Friday's trash has its work saved first, so emptying the trash loses nothing", async () => {
  const repo = monorepo("trashed");
  const lane = await addWorktree(repo, "trashed");
  writeFileSync(path.join(lane.path, "draft.txt"), "draft\n");
  assert.equal(await retireCopy(lane.path), "trashed");
  const ref = git(repo, "for-each-ref", "--format=%(refname)", "refs/friday/saved/").split("\n").find((r) => r.includes("trashed-"));
  assert.ok(ref, "saved before the trash");
  assert.equal(git(repo, "show", `${ref}:draft.txt`), "draft");
});

test("a copy the three-day sweep cleared comes back from its branch, found by the folder it was a copy of", async () => {
  const repo = monorepo("swept");
  const lane = await addWorktree(repo, "swept");
  writeFileSync(path.join(lane.path, "w.txt"), "w\n");
  git(lane.path, "add", ".");
  git(lane.path, "commit", "-qm", "w");
  assert.ok(await dropWorktree(lane.path, "committed"));
  assert.equal(await restoreLane(lane.path), null, "nothing to go on without where it came from");
  assert.equal(await restoreLane(lane.path, repo), lane.path);
  assert.equal(readFileSync(path.join(lane.path, "w.txt"), "utf8"), "w\n");
});

test("tidy parks a quiet, idle lane a session names, and not one whose session is active", async () => {
  const repo = monorepo("tidy");
  const quiet = await addWorktree(repo, "quiet");
  const loud = await addWorktree(repo, "loud");
  const mine = await addWorktree(repo, "mine");
  const referenced = new Set([quiet.path, loud.path, mine.path]);
  const r = await tidy({ inUse: new Set([mine.path]), referenced, quiet: new Set([quiet.path, mine.path]), liveSids: null, since: Date.now(), parkIdleMs: 0 });
  assert.equal(r.parked, 1);
  assert.ok(r.freed > 0);
  assert.ok(!existsSync(quiet.path));
  assert.ok(existsSync(loud.path));
  assert.ok(existsSync(mine.path), "an agent here works in it");
  const m = await measure(referenced);
  const copies = m.piles.find((p) => p.id === "copies")!;
  assert.equal(copies.parked, 1);
  assert.ok((copies.freed ?? 0) > 0);
  // Its session deleted: the record goes, the branch stays.
  await tidy({ inUse: new Set(), referenced: new Set([loud.path, mine.path]), quiet: null, liveSids: null, since: Date.now() });
  assert.equal(await parkedLane(quiet.path), null);
  assert.ok(git(repo, "rev-parse", "--verify", quiet.branch));
});

test("a made project folder with nothing in it goes to the trash; one with work, or in use, stays", async () => {
  const root = path.join(home, "Friday", "Projects");
  const empty = await projectFolder("an empty idea", { name: "Ada" }, root);
  const used = await projectFolder("a used idea", { name: "Ada" }, root);
  const named = await projectFolder("a named idea", { name: "Ada" }, root);
  writeFileSync(path.join(used, "index.html"), "<p>hi</p>\n");
  assert.equal(await emptyProject(empty), true);
  assert.equal(await emptyProject(used), false, "an untracked file");
  // Ignored files count too.
  const ignoredOnly = await projectFolder("ignored only", { name: "Ada" }, root);
  writeFileSync(path.join(ignoredOnly, ".gitignore"), "x\n");
  git(ignoredOnly, "add", ".");
  git(ignoredOnly, "commit", "-qm", "ignore");
  assert.equal(await emptyProject(ignoredOnly), false, "a second commit");
  // Friday's own checkpoints of a run: one of the empty folder keeps it empty, one holding a file doesn't.
  const checked = await projectFolder("checkpointed", { name: "Ada" }, root);
  const emptyTree = git(checked, "hash-object", "-t", "tree", "/dev/null");
  git(checked, "update-ref", "refs/friday/checkpoints/a", git(checked, "commit-tree", emptyTree, "-m", "friday checkpoint: run"));
  assert.equal(await emptyProject(checked), true);
  writeFileSync(path.join(checked, "gone.txt"), "was here\n");
  git(checked, "add", "gone.txt");
  const tree = git(checked, "write-tree");
  git(checked, "rm", "-q", "--cached", "gone.txt");
  rmSync(path.join(checked, "gone.txt"));
  git(checked, "update-ref", "refs/friday/checkpoints/b", git(checked, "commit-tree", tree, "-m", "friday checkpoint: run"));
  assert.equal(await emptyProject(checked), false, "a checkpoint held a file");
  assert.equal(await retireProject(named, new Set(), new Set([named])), false, "a session names it");
  assert.equal(await retireProject(empty, new Set([empty]), null), false, "an agent works in it");
  const r = await tidy({ inUse: new Set(), referenced: new Set([named]), liveSids: null, since: Date.now(), graceMs: 0 });
  assert.equal(r.projects, 1);
  assert.ok(!existsSync(empty));
  assert.ok(existsSync(used) && existsSync(named));
  const trashed = readdirSync(path.join(home, ".friday", "trash", "projects"));
  assert.equal(trashed.length, 1);
  assert.ok(trashed[0]!.startsWith(path.basename(empty)));
});

test("an automation with no folder keeps one folder for every run, a new one only while a run before is still in it", async () => {
  const dir = path.join(home, "Friday", "Projects", "nightly-report-ab12cd");
  const ctx = { runners: new Map(), user: { id: "u", name: "Ada" } } as unknown as Parameters<typeof keptProject>[2];
  const first = await keptProject(dir, "nightly report", ctx);
  const second = await keptProject(dir, "nightly report", ctx);
  assert.equal(first, dir);
  assert.equal(second, dir);
  assert.equal(git(dir, "log", "--format=%s"), "Starting point");
  (ctx.runners as Map<string, unknown>).set("s|main", { opts: { cwd: dir } });
  const busy = await keptProject(dir, "nightly report", ctx);
  assert.notEqual(busy, dir);
  // Only under ~/Friday/Projects.
  const elsewhere = await keptProject(path.join(home, "Desktop", "x"), "nightly report", { ...ctx, runners: new Map() } as typeof ctx);
  assert.equal(path.dirname(elsewhere), path.join(home, "Friday", "Projects"));
});
