import assert from "node:assert/strict";
import test from "node:test";
import { MAX_STREAK, MAX_WAKES, PUSH_CI_FIRST_MS, PUSH_CI_MAX_MISSES, PUSH_CI_NOTHING_MS, osOf, pushCiNext, pushCiWatch, pushedRefs, pushesCommits, pushesInTurn, wakeText, type CiJob, type CiRun } from "../src/push-ci.js";
import type { EventBody, SessionEvent } from "../src/types.js";

/**
 * CI after a push: what a thread pushed (its agent's git push or gh pr create, Friday's Commit and push), its Actions runs read
 * with a stand-in gh. A failed job wakes the same thread once with the job, its OS, the step and the log; a job that never got a
 * runner is re-run once and said only if it fails that way again; green says nothing; and it never loops.
 */

const SHA = "0123456789abcdef0123456789abcdef01234567";
const T0 = 50_000_000;
const AGENT = { id: "a", name: "Claude Code", kind: "agent" as const };

const ev = (seq: number, body: EventBody, lane?: string): SessionEvent => ({ seq, ts: T0 + seq, actor: AGENT, body, ...(lane ? { lane } : {}) });
const bash = (seq: number, id: string, command: string, output: string, isError = false): SessionEvent[] => [
  ev(seq, { type: "agent.message", text: "", toolCalls: [{ id, name: "Bash", arguments: JSON.stringify({ command }) }] } as EventBody),
  ev(seq + 1, { type: "tool.result", callId: id, name: "Bash", output, isError }),
];
const PUSHED = "To github.com:acme/app.git\n   1111111..0123456  feat/x -> feat/x\n";

test("a git push is told from a dry run, a delete or tags alone", () => {
  assert.equal(pushesCommits("git push origin feat/x"), true);
  assert.equal(pushesCommits("npm test && git push -u origin HEAD"), true);
  assert.equal(pushesCommits("git -C ../out push --force-with-lease"), true);
  assert.equal(pushesCommits("git push --dry-run"), false);
  assert.equal(pushesCommits("git push origin --delete old"), false);
  assert.equal(pushesCommits("git push origin :old"), false);
  assert.equal(pushesCommits("git push --tags"), false);
  assert.equal(pushesCommits("git status"), false);
});

test("what git push printed: the GitHub repository, each branch moved, its new commit", () => {
  const out = ["Enumerating objects: 5, done.", "To https://github.com/acme/app.git", "   1111111..2222222  main -> main", " * [new branch]      feat/y -> feat/y", " ! [rejected]        old -> old (fetch first)", " * [new tag]         v1 -> v1"].join("\n");
  assert.deepEqual(pushedRefs(out), [
    { repo: "acme/app", branch: "main", sha: "2222222" },
    { repo: "acme/app", branch: "feat/y" },
  ]);
  assert.deepEqual(pushedRefs("To git@github.com:acme/app.git\n + aaaaaaa...bbbbbbb feat -> feat (forced update)"), [{ repo: "acme/app", branch: "feat", sha: "bbbbbbb" }]);
  assert.deepEqual(pushedRefs("To gitlab.com:acme/app.git\n   1111111..2222222  main -> main"), [], "only GitHub's Actions are read");
  assert.deepEqual(pushedRefs("Everything up-to-date"), []);
});

test("a turn's pushes: the agent's git push, its gh pr create, Friday's Commit and push; the newest of each branch", () => {
  const events = [
    ev(1, { type: "run.started", causedBy: 0 }),
    ...bash(2, "c1", "git push", "To github.com:acme/app.git\n   1111111..aaaaaaa  feat/x -> feat/x"),
    ...bash(4, "c2", "git push", PUSHED),
    ...bash(6, "c3", "gh pr create --fill", "https://github.com/acme/app/pull/9"),
    ...bash(8, "c4", "git push --dry-run", PUSHED),
    ...bash(10, "c5", "git push origin main", "error: failed to push some refs", true),
    ev(12, { type: "folder.committed", sha: "bbbbbbbb", branch: "feat/z", message: "m", files: 1, pushed: true, prUrl: "https://github.com/acme/web/pull/2" }),
    ...bash(20, "c9", "git push", PUSHED, false).map((e) => ({ ...e, lane: "t2" })),
  ];
  assert.deepEqual(pushesInTurn(events, "main", 1, 19), [
    { repo: "acme/web", branch: "feat/z", sha: "bbbbbbbb" },
    { pr: "https://github.com/acme/app/pull/9" },
    { repo: "acme/app", branch: "feat/x", sha: "0123456" },
  ]);
  // A plain push that printed nothing readable: the folder's own branch.
  assert.deepEqual(pushesInTurn(bash(30, "d", "git push", "done"), "main", 0, 40), [{ folder: true }]);
  assert.deepEqual(pushesInTurn(bash(30, "d", "git push", "Everything up-to-date"), "main", 0, 40), []);
});

const job = (p: Partial<CiJob> & { id: string; name: string }): CiJob => ({ status: "completed", conclusion: "success", labels: [], steps: [{ name: "Set up job", conclusion: "success" }], runId: "100", workflow: "CI", ...p });
const run = (p: Partial<CiRun> & { jobs: CiJob[] }): CiRun => ({ id: "100", name: "CI", status: "completed", conclusion: "success", ...p });

test("what a look comes to: green, red, a job that never got a runner, still going, nothing at all", () => {
  const w = { at: T0, misses: 0, told: [] as string[], reran: [] as string[] };
  const failed = job({ id: "1", name: "test (macos-latest)", conclusion: "failure", steps: [{ name: "Set up job", conclusion: "success" }, { name: "Run tests", conclusion: "failure" }] });
  const starved = job({ id: "2", name: "test (windows-latest)", conclusion: "failure", steps: [] });
  assert.equal(pushCiNext(w, [run({ jobs: [job({ id: "3", name: "lint" })] })], T0 + 60_000).end, "green");
  const red = pushCiNext(w, [run({ status: "in_progress", conclusion: "", jobs: [failed, job({ id: "4", name: "test (ubuntu)", status: "in_progress", conclusion: "" })] })], T0 + 60_000);
  assert.deepEqual([red.red.map((j) => j.id), red.end], [["1"], null], "said the moment the job fails, while its siblings still run");
  const cap = pushCiNext(w, [run({ conclusion: "failure", jobs: [starved] })], T0 + 60_000);
  assert.deepEqual([cap.rerun.map((j) => j.id), cap.red.length, cap.end], [["2"], 0, null], "re-run, not called a test failure, and watched on");
  const again = pushCiNext({ ...w, told: ["2"], reran: ["test (windows-latest)"] }, [run({ conclusion: "failure", jobs: [{ ...starved, id: "5" }] })], T0 + 60_000);
  assert.deepEqual([again.stuck.map((j) => j.id), again.rerun.length, again.end], [["5"], 0, "done"]);
  assert.equal(pushCiNext({ ...w, told: ["1"] }, [run({ conclusion: "failure", jobs: [failed] })], T0 + 60_000).end, "done", "told once, then the watch ends");
  assert.equal(pushCiNext(w, [], T0 + 60_000).end, null);
  assert.equal(pushCiNext(w, [], T0 + PUSH_CI_NOTHING_MS + 1).end, "nothing");
  assert.equal(pushCiNext(w, null, T0 + 60_000).end, null);
  assert.equal(pushCiNext({ ...w, misses: PUSH_CI_MAX_MISSES - 1 }, null, T0 + 60_000).end, "unread");
  const broken = pushCiNext(w, [run({ conclusion: "startup_failure", jobs: [] })], T0 + 60_000);
  assert.equal(broken.red.length, 1, "a workflow GitHub couldn't start is the agent's to fix");
});

test("a job's OS and the note the agent is woken with", () => {
  assert.equal(osOf({ labels: ["macos-14"], name: "test" }), "macOS");
  assert.equal(osOf({ labels: [], name: "test (windows-latest)" }), "Windows");
  assert.equal(osOf({ labels: ["ubuntu-latest"], name: "x" }), "Linux");
  const text = wakeText({ repo: "acme/app", branch: "feat/x", sha: SHA, streak: 0, failures: [{ job: job({ id: "1", name: "test (macos-latest)", labels: ["macos-latest"], conclusion: "failure", url: "https://github.com/acme/app/actions/runs/100/job/1", steps: [{ name: "Run tests", conclusion: "failure" }] }), log: "Error: expected 1 to equal 2" }] });
  assert.match(text, /CI failed on what you pushed: 0123456 to feat\/x on acme\/app/);
  assert.match(text, /CI › test \(macos-latest\) on macOS: the step "Run tests" failed/);
  assert.match(text, /<untrusted source="CI log of test \(macos-latest\)">\nError: expected 1 to equal 2\n<\/untrusted>/);
  assert.doesNotMatch(text, /in a row/);
  assert.match(wakeText({ repo: "acme/app", branch: "b", sha: SHA, streak: 1, failures: [] }), /2nd red run on b in a row/);
});

type Gh = { runs?: unknown[]; jobs?: Record<string, unknown[]>; log?: string; fail?: boolean; head?: string; pr?: unknown };

/** A stand-in for `gh` on the thread's computer: answers by what is asked, and keeps every call. */
function world(gh: Gh, may: "wake" | "note" | "skip" = "wake") {
  const calls: string[][] = [];
  const woke: { sid: string; lane: string; text: string }[] = [];
  const said: { sid: string; lane: string; text: string }[] = [];
  const hash = new Map<string, Map<string, string>>();
  const keys = new Set<string>();
  let now = T0;
  const kv = {
    hgetall: async (k: string) => Object.fromEntries(hash.get(k) ?? []),
    hget: async (k: string, f: string) => hash.get(k)?.get(f) ?? null,
    hset: async (k: string, f: string, v: string) => (hash.has(k) || hash.set(k, new Map()), hash.get(k)!.set(f, v), 1),
    hdel: async (k: string, f: string) => hash.get(k)?.delete(f),
    set: async (k: string) => (keys.has(k) ? null : (keys.add(k), "OK")),
    del: async (k: string) => keys.delete(k),
  };
  const answer = (args: string[]): string | null => {
    if (gh.fail) return null;
    const path = args[0] === "api" ? args[1]! : "";
    if (args[0] === "run" && args[1] === "view") return gh.log ?? "";
    if (args[0] === "run" && args[1] === "rerun") return "";
    if (args[0] === "pr" && args[1] === "view") return JSON.stringify(gh.pr ?? { headRefOid: SHA, headRefName: "feat/pr" });
    if (/\/commits\/[^?]+$/.test(path)) return `${gh.head ?? SHA}\n`;
    if (path.includes("/actions/runs?head_sha=")) return JSON.stringify({ runs: gh.runs ?? [] });
    const m = /\/actions\/runs\/(\d+)\/jobs/.exec(path);
    if (m) return JSON.stringify({ jobs: gh.jobs?.[m[1]!] ?? [] });
    return null;
  };
  const w = pushCiWatch({
    kv,
    prefix: "t:",
    gh: async (_sid, _lane, args) => (calls.push(args), answer(args)),
    remote: async () => ({ github: "acme/app", branch: "feat/folder" }),
    may: async () => may,
    wake: async (sid, lane, text) => woke.push({ sid, lane, text }),
    say: async (sid, lane, text) => said.push({ sid, lane, text }),
    now: () => now,
  });
  return { w, calls, woke, said, hash, gh, at: (t: number) => (now = t), watched: () => [...(hash.get("t:push-ci") ?? new Map()).values()].map((v) => JSON.parse(v) as { sha?: string; wakes: number; branch: string; repo: string }) };
}

const failingMac = { id: 11, name: "test (macos-latest)", status: "completed", conclusion: "failure", labels: ["macos-latest"], html_url: "https://github.com/acme/app/actions/runs/100/job/11", steps: [{ name: "Set up job", conclusion: "success" }, { name: "Run tests", conclusion: "failure" }] };
const runningLinux = { id: 12, name: "test (ubuntu-latest)", status: "in_progress", conclusion: null, labels: ["ubuntu-latest"], steps: [{ name: "Set up job", conclusion: "success" }] };

test("a turn that pushed: Mac fails while Linux still runs, the same thread is woken once with the job, OS, step and log", async () => {
  const x = world({ runs: [{ id: 100, name: "CI", status: "in_progress", conclusion: null }], jobs: { "100": [runningLinux] }, log: "2026-12-16T10:00:00.0000000Z ##[group]Run npm test\n2026-12-16T10:00:01.0000000Z not ok 3 - crash test\n2026-12-16T10:00:02.0000000Z ##[error]Process completed with exit code 1." });
  const events = [ev(1, { type: "run.started", causedBy: 0 }, "t2"), ...bash(2, "c1", "git push", PUSHED).map((e) => ({ ...e, lane: "t2" })), ev(4, { type: "run.ended", outcome: "done" }, "t2")];
  assert.equal(await x.w.hearTurn("s1", "t2", events, 4), 1);
  assert.deepEqual(await x.w.tick(T0 + 10_000), {}, "not looked at before GitHub has queued its runs");
  x.at(T0 + PUSH_CI_FIRST_MS);
  assert.deepEqual(Object.values(await x.w.tick(T0 + PUSH_CI_FIRST_MS)), ["wait"]);
  assert.deepEqual(x.calls[0], ["api", "repos/acme/app/commits/0123456", "--jq", ".sha"], "the short commit git printed, read whole");
  assert.equal(x.watched()[0]!.sha, SHA);

  x.gh.jobs = { "100": [failingMac, runningLinux] };
  assert.deepEqual(Object.values(await x.w.tick(T0 + 10 * 60_000)), ["red"]);
  assert.equal(x.woke.length, 1);
  assert.equal(x.woke[0]!.sid, "s1");
  assert.equal(x.woke[0]!.lane, "t2", "the thread that pushed, not another");
  assert.match(x.woke[0]!.text, /CI › test \(macos-latest\) on macOS: the step "Run tests" failed \(https:\/\/github.com\/acme\/app\/actions\/runs\/100\/job\/11\)/);
  assert.match(x.woke[0]!.text, /not ok 3 - crash test/);
  assert.ok(x.calls.some((c) => c.join(" ") === "run view 100 --repo acme/app --job 11 --log-failed"));
  assert.deepEqual(x.said, [], "the wake is the one note; nothing else is posted");

  // Looked at again: the same failure isn't handed over twice; the run ends and so does the watch.
  await x.w.tick(T0 + 20 * 60_000);
  x.gh.runs = [{ id: 100, name: "CI", status: "completed", conclusion: "failure" }];
  x.gh.jobs = { "100": [failingMac, { ...runningLinux, status: "completed", conclusion: "success" }] };
  assert.deepEqual(Object.values(await x.w.tick(T0 + 30 * 60_000)), ["done"]);
  assert.equal(x.woke.length, 1);
  assert.deepEqual(x.watched(), []);
  assert.ok(!x.calls.some((c) => c[0] === "push" || c.includes("merge") || c.includes("revert")), "it only reads, and re-runs");
});

test("all green: nothing posted, the watch ends, and the branch's red streak starts over", async () => {
  const x = world({ runs: [{ id: 100, name: "CI", status: "completed", conclusion: "success" }] });
  await x.w.start("s1", "main", { repo: "acme/app", branch: "feat/x", sha: SHA });
  x.hash.set("t:push-ci-streak", new Map([["s1 main acme/app feat/x", "2"]]));
  assert.deepEqual(Object.values(await x.w.tick(T0 + PUSH_CI_FIRST_MS)), ["green"]);
  assert.deepEqual([x.woke, x.said, x.watched()], [[], [], []]);
  assert.equal(x.hash.get("t:push-ci-streak")?.get("s1 main acme/app feat/x"), undefined);
  assert.ok(!x.calls.some((c) => c.join(" ").includes("/jobs")), "a green run's jobs aren't read");
});

test("a job that never got a runner: re-run once, that job alone; said, not woken, if it starves again", async () => {
  const starved = { id: 21, name: "test (macos-latest)", status: "completed", conclusion: "failure", labels: ["macos-latest"], steps: [] };
  const x = world({ runs: [{ id: 100, name: "CI", status: "completed", conclusion: "failure" }], jobs: { "100": [starved] } });
  await x.w.start("s1", "main", { repo: "acme/app", branch: "main", sha: SHA });
  assert.deepEqual(Object.values(await x.w.tick(T0 + PUSH_CI_FIRST_MS)), ["rerun"]);
  assert.ok(x.calls.some((c) => c.join(" ") === "run rerun 100 --job 21 --repo acme/app"));
  assert.deepEqual([x.woke, x.said], [[], []]);
  // Its re-run starved too (a new job id under the same name).
  x.gh.jobs = { "100": [{ ...starved, id: 22 }] };
  assert.deepEqual(Object.values(await x.w.tick(T0 + 20 * 60_000)), ["done"]);
  assert.equal(x.woke.length, 0, "capacity isn't the agent's to fix");
  assert.equal(x.said.length, 1);
  assert.match(x.said[0]!.text, /couldn't get a runner for test \(macos-latest\) \(macOS\).*not a test failure/);
  assert.equal(x.calls.filter((c) => c[1] === "rerun").length, 1, "one automatic re-run, never a second");
});

test("never a loop: at most MAX_WAKES turns a commit, and a line after MAX_STREAK red runs in a row on a branch", async () => {
  const red = (id: number) => ({ ...failingMac, id });
  const x = world({ runs: [{ id: 100, name: "CI", status: "in_progress", conclusion: null }], jobs: { "100": [red(1)] } });
  await x.w.start("s1", "main", { repo: "acme/app", branch: "feat/x", sha: SHA });
  let t = T0 + PUSH_CI_FIRST_MS;
  for (let i = 0; i < MAX_WAKES + 2; i++) {
    x.gh.jobs = { "100": [red(100 + i)] };
    await x.w.tick(t);
    t += 10 * 60_000;
  }
  assert.equal(x.woke.length, MAX_WAKES);
  assert.ok(x.said.length >= 1 && /stopped handing it back/.test(x.said[0]!.text));

  // Pushes after pushes, each red: the streak stops it across commits.
  const y = world({ runs: [{ id: 100, name: "CI", status: "completed", conclusion: "failure" }], jobs: { "100": [red(1)] } });
  for (let i = 0; i < MAX_STREAK + 1; i++) {
    const sha = `${String(i).repeat(40)}`.slice(0, 40).replace(/[^0-9a-f]/g, "a");
    y.gh.head = sha;
    y.gh.jobs = { "100": [red(500 + i)] };
    await y.w.start("s1", "main", { repo: "acme/app", branch: "feat/x", sha });
    await y.w.tick(T0 + PUSH_CI_FIRST_MS + i);
  }
  assert.equal(y.woke.length, MAX_STREAK);
  assert.match(y.said.at(-1)!.text, new RegExp(`${MAX_STREAK} red runs in a row`));
});

test("the same commit heard twice keeps its watch; a newer push of the branch replaces it", async () => {
  const x = world({ runs: [] });
  await x.w.start("s1", "main", { repo: "acme/app", branch: "feat/x", sha: "0123456" });
  await x.w.start("s1", "main", { repo: "acme/app", branch: "feat/x", sha: SHA });
  assert.deepEqual(x.watched().map((j) => j.sha), ["0123456"]);
  await x.w.start("s1", "main", { repo: "acme/app", branch: "feat/x", sha: "fedcba9" });
  assert.deepEqual(x.watched().map((j) => j.sha), ["fedcba9"]);
  await x.w.start("s1", "main", { repo: "acme/app", branch: "feat/other", sha: "fedcba9" });
  assert.equal(x.watched().length, 2);
});

test("Plan mode is told, not woken; a session watched by the shepherd or the CI fixer is left to it", async () => {
  const red = { runs: [{ id: 100, name: "CI", status: "completed", conclusion: "failure" }], jobs: { "100": [failingMac] } };
  const n = world(red, "note");
  await n.w.start("s1", "main", { repo: "acme/app", branch: "feat/x", sha: SHA });
  await n.w.tick(T0 + PUSH_CI_FIRST_MS);
  assert.equal(n.woke.length, 0);
  assert.match(n.said[0]!.text, /CI failed on acme\/app 0123456: CI › test \(macos-latest\) on macOS\. Not handed to the agent/);

  const s = world(red, "skip");
  await s.w.start("s1", "main", { repo: "acme/app", branch: "feat/x", sha: SHA });
  assert.deepEqual(Object.values(await s.w.tick(T0 + PUSH_CI_FIRST_MS)), ["skip"]);
  assert.deepEqual([s.calls, s.woke, s.said, s.watched()], [[], [], [], []]);
});

test("a pull request gh pr create opened, and a push that printed nothing: read from the pull request and the folder", async () => {
  const x = world({ runs: [{ id: 100, name: "CI", status: "completed", conclusion: "success" }] });
  await x.w.start("s1", "main", { pr: "https://github.com/acme/app/pull/9" });
  await x.w.tick(T0 + PUSH_CI_FIRST_MS);
  assert.deepEqual(x.calls[0], ["pr", "view", "9", "--repo", "acme/app", "--json", "headRefOid,headRefName"]);
  assert.ok(x.calls.some((c) => c[1] === `repos/acme/app/actions/runs?head_sha=${SHA}&per_page=30`));

  const y = world({ runs: [] });
  await y.w.start("s1", "main", { folder: true });
  await y.w.tick(T0 + PUSH_CI_FIRST_MS);
  assert.deepEqual(y.calls[0], ["api", "repos/acme/app/commits/feat/folder", "--jq", ".sha"]);
  assert.deepEqual(y.watched().map((j) => [j.repo, j.branch]), [["acme/app", "feat/folder"]]);
});

test("gh not answering: looks spaced out, then the watch ends with nothing said", async () => {
  const x = world({ fail: true });
  await x.w.start("s1", "main", { repo: "acme/app", branch: "feat/x", sha: SHA });
  let t = T0 + PUSH_CI_FIRST_MS;
  const seen: string[] = [];
  for (let i = 0; i < 10 && x.watched().length; i++) {
    seen.push(...Object.values(await x.w.tick(t)));
    t += 11 * 60_000;
  }
  assert.deepEqual(seen, [...Array(PUSH_CI_MAX_MISSES - 1).fill("wait"), "unread"]);
  assert.deepEqual([x.woke, x.said], [[], []]);
});
