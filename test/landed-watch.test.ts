import assert from "node:assert/strict";
import test from "node:test";
import { DEPLOY_GRACE_MS, LANDED_LOOK_MS, LANDED_MAX_MISSES, LANDED_MAX_MS, NOTHING_MS, checkItems, deployItem, fixText, landedNext, landedWatch, prRef, statusItems, type LandedItem } from "../src/landed-watch.js";
import { project } from "../src/session/projection.js";
import { FRIDAY } from "../src/shepherd.js";
import type { EventBody, SessionEvent } from "../src/types.js";

/**
 * Watch it land: after a pull request Friday saw through merged, main's checks and deploys on the merge commit, read with a
 * stand-in gh. Landed when all are green, one red card when one fails, Fix it's instruction from the failing log, and never a
 * merge, a revert or a push.
 */

const URL = "https://github.com/acme/app/pull/7";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const T0 = 10_000_000;

type Gh = { checks?: unknown; status?: unknown; deploys?: unknown; deployStatus?: Record<string, unknown>; pr?: unknown; log?: string; fail?: boolean };

/** A stand-in for `gh` on the session's machine: answers by what is asked, and keeps every call. */
function world(gh: Gh) {
  const calls: string[][] = [];
  const said: { sid: string; body: EventBody; lane: string }[] = [];
  const hash = new Map<string, Map<string, string>>();
  const keys = new Set<string>();
  let now = T0;
  const kv = {
    hgetall: async (k: string) => Object.fromEntries(hash.get(k) ?? []),
    hset: async (k: string, f: string, v: string) => (hash.has(k) || hash.set(k, new Map()), hash.get(k)!.set(f, v), 1),
    hdel: async (k: string, f: string) => hash.get(k)?.delete(f),
    set: async (k: string) => (keys.has(k) ? null : (keys.add(k), "OK")),
    del: async (k: string) => keys.delete(k),
  };
  const answer = (args: string[]): string | null => {
    if (gh.fail) return null;
    const path = args[0] === "api" ? args[1]! : "";
    if (args[0] === "pr" && args[1] === "view") return JSON.stringify(gh.pr ?? { state: "MERGED", baseRefName: "main", mergeCommit: { oid: SHA } });
    if (args[0] === "run" && args[1] === "view") return gh.log ?? "";
    if (path.includes("/check-runs")) return JSON.stringify(gh.checks ?? { check_runs: [] });
    if (path.endsWith("/status")) return JSON.stringify(gh.status ?? { statuses: [] });
    const dep = /deployments\/(\d+)\/statuses/.exec(path);
    if (dep) return JSON.stringify(gh.deployStatus?.[dep[1]!] ?? []);
    if (path.includes("/deployments?")) return JSON.stringify(gh.deploys ?? []);
    return null;
  };
  const w = landedWatch({
    kv,
    prefix: "t:",
    gh: async (_sid, _lane, args) => (calls.push(args), answer(args)),
    say: async (sid, body, lane) => said.push({ sid, body, lane }),
    now: () => now,
  });
  return { w, calls, said, gh, at: (t: number) => (now = t), jobs: () => hash.get("t:landed") ?? new Map() };
}

const run = (name: string, status: string, conclusion: string | null, id = 1, url = `https://github.com/acme/app/actions/runs/55/job/${id}`) => ({ id, name, status, conclusion, html_url: url });
const landedOf = (said: { body: EventBody }[]) => said.map((s) => s.body).filter((b): b is Extract<EventBody, { type: "pr.landed" }> => b.type === "pr.landed");

test("check runs: the newest of each name, cancelled and skipped not counted against main, Actions run and job kept", () => {
  const items = checkItems({
    check_runs: [run("test", "completed", "failure", 1), run("test", "completed", "success", 2), run("lint", "completed", "cancelled", 3), run("build", "in_progress", null, 4), run("e2e", "completed", "timed_out", 5), run("gate", "completed", "action_required", 6)],
  });
  const by = Object.fromEntries(items.map((i) => [i.name, i]));
  assert.equal(by.test!.state, "success", "a re-run that passed replaces the failure");
  assert.equal(by.lint!.state, "success");
  assert.equal(by.build!.state, "pending");
  assert.equal(by.e2e!.state, "failure");
  assert.equal(by.gate!.state, "pending", "waiting on a person isn't failed");
  assert.equal(by.e2e!.runId, "55");
  assert.equal(by.e2e!.jobId, "5");
  assert.deepEqual(statusItems({ statuses: [{ context: "ci/render", state: "error", target_url: "https://x.test/1" }] }), [{ name: "ci/render", kind: "check", state: "failure", url: "https://x.test/1" }]);
  assert.equal(deployItem("production", [{ state: "in_progress" }]).state, "pending");
  assert.equal(deployItem("production", [{ state: "failure", log_url: "https://x.test/log" }]).url, "https://x.test/log");
  assert.equal(prRef("https://github.com/acme/app/pull/7")?.number, 7);
  assert.equal(prRef("https://gitlab.com/acme/app/-/merge_requests/7"), null);
});

test("the decision: red at once, landed once all are green (a moment for a deploy), and it ends on its own", () => {
  const job = { mergedAt: T0, misses: 0 };
  const green: LandedItem = { name: "test", kind: "check", state: "success" };
  const red: LandedItem = { name: "test", kind: "check", state: "failure" };
  const pending: LandedItem = { name: "build", kind: "check", state: "pending" };
  const deployed: LandedItem = { name: "production", kind: "deploy", state: "success" };
  assert.equal(landedNext(job, [green, red, pending], T0 + 60_000).kind, "red", "a failure is said without waiting for the rest");
  assert.equal(landedNext(job, [green, pending], T0 + 60_000).kind, "wait");
  assert.equal(landedNext(job, [green], T0 + 60_000).kind, "wait", "checks green, a deploy may still start");
  assert.deepEqual(landedNext(job, [green], T0 + DEPLOY_GRACE_MS), { kind: "landed", count: 1 });
  assert.deepEqual(landedNext(job, [green, deployed], T0 + 60_000), { kind: "landed", count: 2 });
  assert.equal(landedNext(job, [{ ...deployed, state: "failure" }], T0 + 60_000).kind, "red", "a failed deploy is main going red too");
  assert.deepEqual(landedNext(job, [pending], T0 + LANDED_MAX_MS + 1), { kind: "stop", why: "time" });
  assert.equal(landedNext(job, [], T0 + 60_000).kind, "wait");
  assert.deepEqual(landedNext(job, [], T0 + NOTHING_MS + 1), { kind: "stop", why: "nothing" });
  assert.equal(landedNext(job, null, T0 + 60_000).kind, "wait");
  assert.deepEqual(landedNext({ mergedAt: T0, misses: LANDED_MAX_MISSES - 1 }, null, T0 + 60_000), { kind: "stop", why: "unread" });
});

test("green on main: watching, then Landed, and the watch ends", async () => {
  const x = world({ checks: { check_runs: [run("test", "in_progress", null)] } });
  assert.equal(await x.w.start("s1", URL, "main"), true);
  assert.deepEqual(landedOf(x.said).map((b) => b.state), ["watching"]);
  assert.deepEqual(await x.w.tick(T0 + 1000), {}, "not looked at before its first minute");
  assert.equal((await x.w.tick(T0 + 61_000)).s1, "wait");
  x.gh.checks = { check_runs: [run("test", "completed", "success")] };
  x.gh.deploys = [{ id: 9, environment: "production", created_at: "2026-12-16T10:00:00Z" }, { id: 8, environment: "production", created_at: "2026-12-16T09:00:00Z" }];
  x.gh.deployStatus = { "9": [{ state: "success", environment_url: "https://app.test" }], "8": [{ state: "failure" }] };
  assert.equal((await x.w.tick(T0 + 61_000 + LANDED_LOOK_MS)).s1, "landed", "the newest deploy of an environment is the one that counts");
  const last = landedOf(x.said).at(-1)!;
  assert.equal(last.state, "landed");
  assert.equal(last.sha, SHA);
  assert.equal(last.count, 2);
  assert.equal(x.jobs().size, 0);
  assert.equal(await x.w.watching("s1"), false);
  assert.ok(x.calls.some((a) => a.includes("--jq")), "only the fields it reads are asked for");
});

test("red on main: one card naming the check, Fix it's instruction carries the log, nothing is ever merged or pushed", async () => {
  const x = world({ checks: { check_runs: [run("unit tests", "completed", "failure", 77), run("lint", "completed", "success", 78)] }, log: "FAIL test/a.test.ts\nexpected 1, got 2" });
  await x.w.start("s1", URL, "lane-2");
  assert.equal((await x.w.tick(T0 + 61_000)).s1, "red");
  const red = landedOf(x.said).at(-1)!;
  assert.equal(red.state, "red");
  assert.equal(red.text, "main went red after #7: unit tests");
  assert.equal(red.base, "main");
  assert.equal(red.failing?.[0]?.runId, "55");
  assert.equal(x.said.at(-1)!.lane, "lane-2", "said where the pull request's agent works");
  assert.equal(x.jobs().size, 0, "one card: the watch ends with it");
  assert.equal(Object.keys(await x.w.tick(T0 + 61_000 + LANDED_LOOK_MS)).length, 0);

  const text = await x.w.fixFor("s1", red, "lane-2");
  assert.ok(text);
  assert.match(text, /expected 1, got 2/);
  assert.match(text, /new branch off origin\/main/);
  assert.match(text, /Never push to main/);
  assert.ok(x.calls.some((a) => a[0] === "run" && a.includes("--log-failed") && a.includes("--job") && a.includes("77")));
  // Read-only, whatever happens: no merge, revert, push, or a write to GitHub's API.
  for (const a of x.calls) {
    assert.ok(!a.some((p) => /^(merge|revert|push|rerun|create|edit|close)$/.test(p)), `gh ${a.join(" ")}`);
    assert.ok(!a.includes("-X") && !a.includes("--method"), `gh ${a.join(" ")}`);
  }
  assert.equal(await x.w.fixFor("s1", { ...red, state: "landed" }, "lane-2"), null, "only a red card is fixed");
});

test("gh not answering: looked at less often, then given up quietly", async () => {
  const x = world({ fail: true });
  await x.w.start("s1", URL, "main");
  let t = T0 + 61_000;
  const waits: number[] = [];
  for (let i = 0; i < LANDED_MAX_MISSES; i++) {
    const r = await x.w.tick(t);
    const job = x.jobs().get("s1");
    if (!job) {
      assert.equal(r.s1, "stopped: unread");
      break;
    }
    const j = JSON.parse(job) as { next: number; wait: number };
    waits.push(j.wait);
    t = j.next;
  }
  assert.ok(waits.length >= 2 && waits[1]! > waits[0]!, `waits grow: ${waits.join(", ")}`);
  assert.equal(landedOf(x.said).at(-1)!.state, "stopped");
  assert.equal(x.jobs().size, 0);
});

test("not a GitHub pull request: nothing is watched", async () => {
  const x = world({});
  assert.equal(await x.w.start("s1", "https://gitlab.com/acme/app/-/merge_requests/3", "main"), false);
  assert.equal(x.said.length, 0);
});

test("fixText names deploys and keeps to a branch and a pull request", () => {
  const t = fixText({ prUrl: URL, number: 7, base: "trunk", sha: SHA, failing: [{ name: "production", kind: "deploy", url: "https://x.test" }], logs: [] });
  assert.match(t, /trunk went red after #7/);
  assert.match(t, /the production deploy \(https:\/\/x\.test\)/);
  assert.match(t, /pull request into trunk/);
  assert.doesNotMatch(t, /```/, "no log, no empty block");
});

test("the session's pull request is marked as main took it, and only its own merged one", () => {
  const ev = (seq: number, body: EventBody): SessionEvent => ({ seq, ts: T0 + seq, actor: seq < 3 ? { id: "ada", name: "Ada", kind: "human" } : FRIDAY, body });
  const head = [
    ev(1, { type: "session.created", title: "x", ownerId: "ada", ownerName: "Ada", workspaceId: "w", options: {} } as EventBody),
    ev(2, { type: "pr.shepherd", on: true, prUrl: URL }),
    ev(3, { type: "pr.shepherd.ended", outcome: "merged", text: "Merged." }),
  ];
  const landed = (state: "watching" | "landed" | "red" | "fixing" | "stopped", url = URL) => ev(10, { type: "pr.landed", prUrl: url, state });
  assert.equal(project("s", head).pr?.merged, true);
  assert.equal(project("s", [...head, landed("watching")]).pr?.landed, "watching");
  assert.equal(project("s", [...head, landed("watching"), { ...landed("landed"), seq: 11 }]).pr?.landed, "landed");
  assert.equal(project("s", [...head, landed("red"), { ...landed("fixing"), seq: 11 }]).pr?.landed, "red", "red until main is green again");
  assert.equal(project("s", [...head, landed("watching"), { ...landed("stopped"), seq: 11 }]).pr?.landed, undefined, "no verdict, no mark");
  assert.equal(project("s", [...head, landed("landed", "https://github.com/acme/app/pull/8")]).pr?.landed, undefined, "another pull request's landing isn't this one's");
});
