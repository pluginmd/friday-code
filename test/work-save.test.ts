// A thread's work on another computer, saved here at each turn's end (src/work-save.ts; orchestration across computers, 2026-12-18):
// when to save, the key, the cap, and the copy kept replacing the one before.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { SAVE_CAP_BYTES, saveKey, shouldSave, unlessOf, WorkSaves, type SavedWork } from "../src/work-save.js";

const pack = (bytes: number, snapshot = "s1") => ({ bundle: Buffer.alloc(Math.min(bytes, 16)).toString("base64"), ref: "refs/friday/moving/x", head: "h", snapshot, branch: "fix", remote: "git@x:a/b.git", changed: 1, unpushed: 0, bytes });
const work = (bytes: number, snapshot?: string): SavedWork => ({ at: Date.now(), seq: 1, branch: "fix", bundles: [{ repo: "a/b", dir: "/box/b", packed: pack(bytes, snapshot) }] });

test("saved only for a turn on another computer that did something", () => {
  assert.equal(shouldSave({ here: "", changed: true }), false, "a turn here is here already");
  assert.equal(shouldSave({ computer: "", here: "", changed: true }), false);
  assert.equal(shouldSave({ computer: "0123456789abcdef", here: "", changed: true }), true);
  assert.equal(shouldSave({ computer: "0123456789abcdef", here: "", changed: false }), false);
  assert.equal(saveKey("s1", "main"), "friday:worksave:s1:main");
});

test("each turn's copy replaces the last; over the cap nothing is kept and the last stays", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "friday-worksave-"));
  try {
    const saves = new WorkSaves(dir);
    assert.equal(await saves.get("s1", "main"), null, "nothing yet");
    assert.equal(await saves.put("s1", "main", work(1000, "one")), "saved");
    assert.equal(await saves.put("s1", "main", work(1000, "two")), "saved");
    assert.equal((await saves.get("s1", "main"))!.bundles[0]!.packed.snapshot, "two");
    assert.equal(await saves.put("s1", "main", work(SAVE_CAP_BYTES + 1, "big")), "too-big");
    assert.equal((await saves.get("s1", "main"))!.bundles[0]!.packed.snapshot, "two", "the last copy is kept");
    assert.equal(await saves.get("s1", "other"), null, "by lane");
    await saves.drop("s1", "main");
    assert.equal(await saves.get("s1", "main"), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an older turn's save never replaces a newer one, and saves at once both land whole", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "friday-worksave-"));
  try {
    const saves = new WorkSaves(dir);
    const at = (seq: number, snapshot: string): SavedWork => ({ ...work(1000, snapshot), seq });
    assert.equal(await saves.put("s1", "main", at(20, "new")), "saved");
    assert.equal(await saves.put("s1", "main", at(10, "old")), "older", "a slow save of an earlier turn end comes in late");
    assert.equal((await saves.get("s1", "main"))!.bundles[0]!.packed.snapshot, "new");
    // Many at once, each with its own temp file: the newest wins and the file reads whole.
    await Promise.all([30, 25, 40, 35].map((n) => saves.put("s1", "main", at(n, `s${n}`))));
    assert.equal((await saves.get("s1", "main"))!.bundles[0]!.packed.snapshot, "s40");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a turn that wasn't saved marks the last save stale; a session's saves go with it; old ones are swept", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "friday-worksave-"));
  try {
    const saves = new WorkSaves(dir);
    await saves.put("s1", "main", { ...work(1000, "one"), seq: 5 });
    await saves.stale("s1", "main", 9);
    const w = await saves.get("s1", "main");
    assert.equal(w!.stale, true, "not the last turn end any more");
    assert.equal(w!.bundles[0]!.packed.snapshot, "one", "kept as the best there is");
    await saves.put("s1", "main", { ...work(1000, "two"), seq: 12 });
    assert.equal((await saves.get("s1", "main"))!.stale, undefined, "a newer save is the last turn end again");
    await saves.put("s1", "lane-2", { ...work(1000, "x"), seq: 1 });
    await saves.put("s2", "main", { ...work(1000, "y"), seq: 1 });
    await saves.dropSession("s1");
    assert.equal(await saves.get("s1", "main"), null);
    assert.equal(await saves.get("s1", "lane-2"), null);
    assert.ok(await saves.get("s2", "main"), "another session's stays");
    assert.equal(await saves.sweep(14 * 86_400_000, Date.now() + 15 * 86_400_000), 1, "older than 14 days");
    assert.equal(await saves.get("s2", "main"), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a turn whose folder is as it was last saved isn't packed again", () => {
  const p = { ...pack(10), tree: "t1" };
  const last: SavedWork = { at: 1, seq: 1, branch: "fix", bundles: [{ repo: "a/b", dir: "/box/b", packed: p }] };
  assert.deepEqual(unlessOf(last, "/box/b"), { head: "h", tree: "t1", branch: "fix" });
  assert.equal(unlessOf(last, "/box/other"), undefined);
  assert.equal(unlessOf({ ...last, stale: true }, "/box/b"), undefined, "a stale save is packed over");
  assert.equal(unlessOf({ ...last, bundles: [{ repo: "a/b", dir: "/box/b", packed: pack(10) }] }, "/box/b"), undefined, "an older save with no tree");
  assert.equal(unlessOf(null, "/box/b"), undefined);
});
