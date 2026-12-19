// Continue on… (src/continue-on.ts, src/runner/move.ts; spec 21): a session's work packed on one computer and unpacked on another,
// with real git: an origin, two clones, an unpushed commit, and changed, new and deleted files left uncommitted. The folder it was
// packed from is left exactly as it was; the other clone gets the same branch (or one beside it when the name is taken there), the
// commit, and the changes uncommitted. And the pure parts: where it goes, why it can't, and what the agent there is told.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { cantMove, cloneOn, cloneable, movedName, moveTask } from "../src/continue-on.js";
import { packWork, sameRemote, sameWork, unpackWork } from "../src/runner/move.js";
import type { MachineFacts } from "../src/placement.js";

const g = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();

test("work moves between two clones: unpushed commit, changed, new and deleted files, the first folder untouched", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "friday-move-test-"));
  process.env.FRIDAY_WORKTREES = path.join(root, "worktrees");
  // Workspace records (a move by Friday makes one) kept in this test's own folder, never the person's.
  process.env.FRIDAY_STATE_DIR = path.join(root, "state");
  process.env.FRIDAY_WORKSPACES = path.join(root, "state", "workspaces.json");
  try {
    const origin = path.join(root, "origin.git");
    g(root, "init", "-q", "--bare", "-b", "main", origin);
    const a = path.join(root, "a");
    // Both clones keep files as written: with Git for Windows' core.autocrlf=true a checkout writes CRLF, which is git's choice
    // on that computer, not the move's, and the files are compared byte for byte below (2026-12-16).
    const clone = (to: string) => g(root, "clone", "-q", "-c", "core.autocrlf=false", origin, to);
    clone(a);
    writeFileSync(path.join(a, "keep.txt"), "one\n");
    writeFileSync(path.join(a, "gone.txt"), "bye\n");
    writeFileSync(path.join(a, ".gitignore"), "secret.env\n");
    g(a, "add", "-A");
    g(a, "commit", "-qm", "first");
    g(a, "push", "-q", "origin", "main");
    g(a, "checkout", "-qb", "feature");
    g(a, "push", "-q", "-u", "origin", "feature");
    writeFileSync(path.join(a, "local.txt"), "not pushed\n");
    g(a, "add", "local.txt");
    g(a, "commit", "-qm", "unpushed");
    // Uncommitted: one changed (staged), one new, one deleted, and an ignored file that must not travel.
    writeFileSync(path.join(a, "keep.txt"), "one\ntwo\n");
    g(a, "add", "keep.txt");
    writeFileSync(path.join(a, "new.txt"), "brand new\n");
    rmSync(path.join(a, "gone.txt"));
    writeFileSync(path.join(a, "secret.env"), "KEY=1\n");
    const statusBefore = g(a, "status", "--porcelain");
    const headBefore = g(a, "rev-parse", "HEAD");

    const packed = await packWork(a);
    assert.equal(packed.branch, "feature");
    assert.equal(packed.head, headBefore);
    assert.equal(packed.unpushed, 1);
    assert.equal(packed.changed, 3);
    // The folder it came from: same HEAD, same status (staged stays staged), no stash, no leftover ref.
    assert.equal(g(a, "rev-parse", "HEAD"), headBefore);
    assert.equal(g(a, "status", "--porcelain"), statusBefore);
    assert.equal(g(a, "stash", "list"), "");
    assert.equal(g(a, "for-each-ref", "refs/friday"), "");

    // The other computer's clone, which has the branch's pushed part only through origin.
    const b = path.join(root, "b");
    clone(b);
    const made = await unpackWork(b, packed, "Claude Code");
    assert.equal(made.branch, "feature");
    assert.equal(g(made.path, "rev-parse", "HEAD"), headBefore, "HEAD is the real commit, the unpushed one included");
    assert.equal(readFileSync(path.join(made.path, "keep.txt"), "utf8"), "one\ntwo\n");
    assert.equal(readFileSync(path.join(made.path, "new.txt"), "utf8"), "brand new\n");
    assert.equal(readFileSync(path.join(made.path, "local.txt"), "utf8"), "not pushed\n");
    assert.ok(!existsSync(path.join(made.path, "gone.txt")), "a deleted file stays deleted");
    assert.ok(!existsSync(path.join(made.path, "secret.env")), "what .gitignore hides doesn't travel");
    const st = execFileSync("git", ["status", "--porcelain"], { cwd: made.path, encoding: "utf8" }).split("\n").filter(Boolean).sort();
    assert.deepEqual(st, [" D gone.txt", " M keep.txt", "?? new.txt"], "the changes are there uncommitted");
    assert.equal(g(b, "for-each-ref", "refs/friday"), "", "no ref left behind there either");

    // Moved again into the same clone: the branch name is taken there now, so it goes beside it.
    const again = await unpackWork(b, packed, "Claude Code");
    assert.match(again.branch, /^feature-moved-[0-9a-f]{4}$/);
    assert.equal(g(again.path, "rev-parse", "HEAD"), headBefore);

    // A turn that left the folder as it was isn't packed again (a save at each turn end, work-save.ts); one that changed it is.
    assert.ok(packed.tree, "the tree it packed is said");
    assert.equal(await sameWork(a, { head: packed.head, tree: packed.tree!, branch: packed.branch }), true);
    assert.equal(await sameWork(a, { head: packed.head, tree: packed.tree!, branch: "other" }), false, "another branch");
    writeFileSync(path.join(a, "new.txt"), "changed again\n");
    assert.equal(await sameWork(a, { head: packed.head, tree: packed.tree!, branch: packed.branch }), false, "a file changed");
    assert.equal(g(a, "status", "--porcelain").includes("new.txt"), true, "looking changed nothing");

    // Moved by Friday (a thread on another computer): a workspace of its own there, on the thread's own branch, which Bring
    // together finds; a pack that isn't the thread's own (its parent's, sent when it was placed) on a branch named for the thread.
    const moved = await unpackWork(b, packed, "Claude Code", {});
    assert.match(moved.branch, /^feature-moved-[0-9a-f]{4}$/, "keeps the thread's branch name, beside it when taken");
    const { workspaceAt } = await import("../src/runner/workspaces.js");
    assert.equal(workspaceAt(moved.path)?.kind, "machine", "a workspace record, as a placed thread's has");
    const named = await unpackWork(b, packed, "Claude Code", { title: "Fix the totals" });
    assert.notEqual(named.branch.replace(/-moved-.*/, ""), "feature", "never the parent's branch name");

    // A clone of another repo is refused.
    const other = path.join(root, "other");
    g(root, "init", "-q", other);
    g(other, "remote", "add", "origin", "git@github.com:someone/else.git");
    await assert.rejects(() => unpackWork(other, packed, "x"), /is a clone of/);
  } finally {
    delete process.env.FRIDAY_WORKTREES;
    delete process.env.FRIDAY_STATE_DIR;
    delete process.env.FRIDAY_WORKSPACES;
    rmSync(root, { recursive: true, force: true });
  }
});

test("the same repo, however its remote is spelled", () => {
  assert.ok(sameRemote("git@github.com:acme/shop.git", "https://github.com/acme/shop"));
  assert.ok(sameRemote("https://user@github.com/Acme/Shop.git/", "ssh://git@github.com/acme/shop.git"));
  assert.ok(!sameRemote("git@github.com:acme/shop.git", "git@github.com:acme/shop-2.git"));
  assert.ok(!sameRemote("", "x"));
});

test("where it goes, why it can't, and what the agent there is told", () => {
  const facts = { repos: [{ name: "acme/shop", path: "/Users/maya/code/shop" }] } as unknown as MachineFacts;
  assert.equal(cloneOn(facts, "git@github.com:acme/shop.git", "shop"), "/Users/maya/code/shop");
  assert.equal(cloneOn(facts, "git@github.com:acme/other.git", "other"), null);
  assert.equal(cloneOn(facts, "", "shop"), null);
  const ok = { from: "", to: "0123456789abcdef", toName: "Mac mini", connected: true, tool: "Claude Code", toolThere: true, remote: "r", clone: "/x", folder: "shop" };
  assert.equal(cantMove(ok), null);
  assert.match(cantMove({ ...ok, to: "" })!, /already on Mac mini/);
  assert.match(cantMove({ ...ok, connected: false })!, /isn't connected/);
  assert.match(cantMove({ ...ok, toolThere: false })!, /Claude Code isn't set up on Mac mini/);
  assert.match(cantMove({ ...ok, remote: "" })!, /no git remote/);
  assert.match(cantMove({ ...ok, clone: null })!, /isn't cloned on Mac mini/);
  const t = moveTask({ fromName: "MacBook", toName: "Mac mini", branch: "feature", changed: 3, unpushed: 1, working: true, brief: "BRIEF" });
  assert.match(t, /moved from MacBook to Mac mini/);
  assert.match(t, /3 changed files \(uncommitted, as they were\) and 1 commit not yet pushed/);
  assert.match(t, /carry on from where it got to/);
  assert.match(t, /BRIEF$/);
  assert.match(moveTask({ fromName: "a", toName: "b", branch: "", changed: 0, unpushed: 0, working: false, brief: "" }), /wait for the next message/);
  assert.equal(movedName("Claude Code", "Mac mini"), "Claude Code · moved to Mac mini");
  assert.equal(movedName("Claude Code · moved to Mac mini", "MacBook"), "Claude Code · moved to MacBook");
  // A long computer name stays whole within the 40 a lane's name is kept to: the agent's part gives way (the 2026-12-10 sweep).
  assert.equal(movedName("Claude Code", "Aruns-Mac-Studio-2"), "Claude Co… · moved to Aruns-Mac-Studio-2");
  assert.equal(movedName("Claude Code", "Aruns-Mac-Studio-in-the-office"), "Moved to Aruns-Mac-Studio-in-the-office");
});

test("a computer without the repo clones it from the same remote: the remote as the clone takes it", () => {
  assert.equal(cloneable("git@github.com:maya/shop.git"), "git@github.com:maya/shop.git");
  assert.equal(cloneable("https://github.com/maya/shop.git"), "https://github.com/maya/shop.git");
  assert.equal(cloneable("/srv/git/shop.git"), "file:///srv/git/shop.git");
  assert.match(cloneable("C:\\git\\shop.git"), /^file:\/\/\/C:/);
});

test("moved because its computer went away: told it carries on from its last turn end, or that nothing was saved", () => {
  const saved = moveTask({ fromName: "Mac mini", toName: "MacBook", branch: "fix", changed: 2, unpushed: 0, working: true, brief: "BRIEF", saved: { at: Date.UTC(2026, 11, 18, 10, 0) }, gone: "went offline" });
  assert.match(saved, /Mac mini went offline/);
  assert.match(saved, /from its last turn end/);
  assert.match(saved, /Anything done after that is still on Mac mini/);
  assert.match(saved, /carry on from where it got to/);
  const none = moveTask({ fromName: "Mac mini", toName: "MacBook", branch: "", changed: 0, unpushed: 0, working: true, brief: "BRIEF", saved: null, gone: "went offline" });
  assert.match(none, /Nothing of its work was saved/);
  assert.match(none, /start from the branch as you find it/);
  assert.doesNotMatch(none, /last turn end/);
  // The last turn end wasn't saved (too big, a repo that didn't pack): never said to be the last one.
  const stale = moveTask({ fromName: "Mac mini", toName: "MacBook", branch: "fix", changed: 1, unpushed: 0, working: true, brief: "", saved: { at: 1, stale: true }, gone: "went offline" });
  assert.match(stale, /an earlier turn end/);
  assert.doesNotMatch(stale, /its last turn end/);
  // Only the work it was started with (its parent's, sent when it was placed): said so, its own changes still there.
  const first = moveTask({ fromName: "Mac mini", toName: "MacBook", branch: "fix-totals", changed: 0, unpushed: 0, working: true, brief: "", saved: { at: 1, first: true }, gone: "went offline" });
  assert.match(first, /the work it was started with/);
  assert.match(first, /still on Mac mini/);
  assert.doesNotMatch(first, /last turn end/);
  // A move by hand says neither.
  assert.doesNotMatch(moveTask({ fromName: "a", toName: "b", branch: "x", changed: 0, unpushed: 0, working: true, brief: "" }), /saved|last turn end/);
});
