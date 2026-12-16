import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { GH_ERROR_WORDS, ghErrorKind, kindOf, markOf, primaryFor, readViewed, trimLog, viewedState, type PrimaryInput } from "../src/pr-panel-state.js";
import { prAct } from "../src/runner/pr-actions.js";
import { extraOf, prCheckLog, prPanel } from "../src/runner/pr-panel.js";

const base: PrimaryInput = { merged: false, closed: false, draft: false, conflicts: false, behind: false, fails: 0, pending: 0, review: "approved", auto: false, may: true, agent: true, autoAllowed: true, open: 0, head: true };
const pick = (o: Partial<PrimaryInput>) => primaryFor({ ...base, ...o });

test("PR panel: the one button follows where the pull request stands", () => {
  assert.deepEqual([pick({}).act, pick({}).label, pick({}).split], ["merge", "Squash and merge", true]);
  assert.equal(pick({ pending: 2 }).label, "Turn on auto-merge");
  assert.equal(pick({ pending: 2, auto: true }).label, "Turn off auto-merge");
  assert.equal(pick({ review: "review_required" }).act, "auto_merge");
  assert.equal(pick({ fails: 2, pending: 1 }).label, "Fix the failing checks", "red beats running");
  assert.equal(pick({ review: "changes_requested", open: 3 }).label, "Send 3 to the agent");
  assert.equal(pick({ conflicts: true, fails: 1 }).label, "Resolve conflicts with AI", "a conflict comes before the checks");
  assert.equal(pick({ behind: true }).label, "Update branch");
  assert.equal(pick({ draft: true, conflicts: true }).label, "Mark ready for review", "a draft is marked ready first");
  assert.equal(pick({ closed: true }).label, "Reopen");
  assert.deepEqual([pick({ merged: true, closed: true }).label, pick({ merged: true }).quiet], ["Revert PR", true], "merged wins over closed");
  assert.equal(kindOf({ ...base, queue: true }), "queue");
  assert.equal(pick({ queue: true }).label, "Add to merge queue");
});

test("PR panel: a button that can't be pressed says why", () => {
  assert.match(pick({ may: false }).off ?? "", /person steering/);
  assert.match(pick({ fails: 1, agent: false }).off ?? "", /agent isn't connected/);
  assert.match(pick({ head: false }).off ?? "", /which commit/);
  assert.equal(pick({ pending: 1, autoAllowed: false }).label, "Checks are running");
  assert.match(pick({ pending: 1, autoAllowed: false }).off ?? "", /Auto-merge is off/);
  assert.equal(pick({ draft: true, head: false }).off, undefined, "marking ready needs no head");
});

test("PR panel: GitHub's refusals are told apart", () => {
  assert.equal(ghErrorKind("Head branch was modified. Review and try the merge again."), "head");
  assert.equal(ghErrorKind("API rate limit exceeded for user ID 1."), "rate");
  assert.equal(ghErrorKind("GitHub answered 429."), "rate");
  assert.equal(ghErrorKind("Connect GitHub first."), "auth");
  assert.equal(ghErrorKind("GitHub didn't accept the login on this computer. Connect GitHub again."), "auth");
  assert.equal(ghErrorKind("fetch failed"), "network");
  assert.equal(ghErrorKind("Pull Request is not mergeable"), "other");
  assert.ok(GH_ERROR_WORDS.network.title && GH_ERROR_WORDS.rate.title && GH_ERROR_WORDS.auth.title);
});

test("PR panel: a log is cut to the end of the failure, without timestamps or markers", () => {
  const log = ["2026-12-13T10:00:00.1234567Z ##[group]Run npm test", "2026-12-13T10:00:01.0000000Z > app@1 test", ...Array.from({ length: 60 }, (_, i) => `2026-12-13T10:00:02.0000000Z line ${i}`), "2026-12-13T10:00:03.0000000Z \u001b[31mAssertionError: 1 !== 2\u001b[0m", "2026-12-13T10:00:04.0000000Z ##[error]Process completed with exit code 1.", "2026-12-13T10:00:05.0000000Z Post job cleanup.", "2026-12-13T10:00:06.0000000Z Cleaning up orphan processes"].join("\n");
  const t = trimLog(log, 10);
  assert.equal(t.lines.length, 10);
  assert.equal(t.lines.at(-1), "Error: Process completed with exit code 1.", "it ends at the last error, not the cleanup");
  assert.ok(t.lines.includes("AssertionError: 1 !== 2"), "colour codes are gone");
  assert.equal(t.more, true);
  assert.ok(!t.lines.some((l) => /^\d{4}-/.test(l) || l.includes("##[")));
  assert.deepEqual(trimLog("a\nb", 10), { lines: ["a", "b"], total: 2, more: false });
  assert.equal(trimLog("one\ntwo\nthree\nfour", 2).more, true, "show more when there is more");
});

test("PR panel: Viewed is per file and head, and a push to a viewed file reopens it", () => {
  assert.deepEqual(readViewed("not json"), {});
  assert.deepEqual(readViewed('["x"]'), {});
  assert.deepEqual(readViewed('{"a.ts":"h1|3/1","b.ts":4}'), { "a.ts": "h1|3/1" });
  const map = { "a.ts": markOf("h1", "3/1"), "b.ts": markOf("h1", "5/0"), "gone.ts": markOf("h1", "1/1") };
  const same = viewedState(map, { "a.ts": "3/1", "b.ts": "5/0" }, "h1");
  assert.deepEqual([[...same.viewed].sort(), [...same.changed]], [["a.ts", "b.ts"], []]);
  // A push: b.ts now has other lines, a.ts is as it was.
  const pushed = viewedState(map, { "a.ts": "3/1", "b.ts": "9/2" }, "h2");
  assert.deepEqual([[...pushed.viewed], [...pushed.changed]], [["a.ts"], ["b.ts"]]);
});

// ── the runner, against a stand-in GitHub ─────────────────────────────────────────────────────────────────────────────

interface Call {
  method: string;
  url: string;
  body: Record<string, unknown> | null;
}

async function standIn(answer: (c: Call) => { status?: number; body?: unknown; text?: string }) {
  const calls: Call[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const call: Call = { method: req.method ?? "GET", url: req.url ?? "", body: raw ? (JSON.parse(raw) as Record<string, unknown>) : null };
      calls.push(call);
      const a = answer(call);
      res.statusCode = a.status ?? 200;
      if (a.text !== undefined) res.end(a.text);
      else res.end(a.body === undefined ? "" : JSON.stringify(a.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.FRIDAY_GITHUB_API = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.GITHUB_TOKEN = "stand-in-token-not-real";
  return { calls, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const URL_ = "https://github.com/acme/app/pull/42";
const gql = (c: Call) => String(c.body?.query ?? "");

test("PR panel: reading a pull request gives its head, threads, required checks, auto-merge and queue", async () => {
  const gh = await standIn(() => ({
    body: {
      data: {
        viewer: { login: "ada" },
        repository: {
          squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: true, autoMergeAllowed: true, deleteBranchOnMerge: false,
          mergeQueue: { id: "MQ_1" },
          pullRequest: {
            id: "PR_1", state: "OPEN", isDraft: false, isCrossRepository: false, headRefOid: "abc1234", mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED", isInMergeQueue: false,
            autoMergeRequest: { mergeMethod: "SQUASH", enabledBy: { login: "ada" } }, headRef: { id: "REF_1" }, mergeCommit: null,
            reviewThreads: { totalCount: 70, nodes: [
              { id: "PRRT_1", isResolved: false, isOutdated: false, path: "src/a.ts", line: 12, originalLine: 11, viewerCanResolve: true, comments: { nodes: [{ author: { login: "maya" }, body: "Round per window.", createdAt: "2026-12-13T09:00:00Z" }, { author: null, body: "ok", createdAt: "bad" }] } },
              { id: "PRRT_2", isResolved: true, isOutdated: true, path: "src/b.ts", line: null, originalLine: 4, viewerCanResolve: false, comments: { nodes: [{ author: { login: "kit" }, body: "nit", createdAt: "2026-12-13T08:00:00Z" }] } },
              { id: "PRRT_3", comments: { nodes: [] } },
            ] },
            commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: "CheckRun", name: "build", isRequired: true }, { __typename: "CheckRun", name: "docs", isRequired: false }, { __typename: "StatusContext", context: "ci/legacy", isRequired: true }] } } } }] },
          },
        },
      },
    },
  }));
  try {
    const x = await prPanel({ url: URL_, base: "main" });
    assert.equal(x.head, "abc1234");
    assert.deepEqual([x.state, x.mergeable, x.mergeState, x.queue, x.autoMergeAllowed], ["open", "mergeable", "BLOCKED", true, true]);
    assert.deepEqual(x.autoMerge, { method: "squash", by: "ada" });
    assert.deepEqual(x.required, ["build", "ci/legacy"]);
    assert.deepEqual(x.methods, { squash: true, merge: false, rebase: true });
    assert.equal(x.threads.length, 2, "a thread with no comments is dropped");
    assert.deepEqual([x.threads[0]!.line, x.threads[0]!.comments[1]!.author, x.threads[1]!.line, x.threads[1]!.canResolve, x.threads[1]!.outdated], [12, "someone", 4, false, true]);
    assert.equal(x.threadsMore, true);
    assert.equal(x.viewer, "ada");
    assert.equal(gh.calls.length, 1, "one question to GitHub, and the base came with the call");
    assert.equal((gh.calls[0]!.body!.variables as { base: string }).base, "main");
    assert.throws(() => extraOf({ repository: { pullRequest: null } }), /doesn't know that pull request/);
  } finally {
    await gh.close();
  }
});

test("PR panel: each action says to GitHub exactly what was pressed, and guards what it should", async () => {
  const gh = await standIn((c) => {
    if (c.method === "GET" && c.url.endsWith("/pulls/42")) return { body: { node_id: "PR_1", state: "closed", merged: true, head: { ref: "friday/pricing", repo: { full_name: "acme/app" } }, base: { ref: "main", repo: { full_name: "acme/app", default_branch: "main" } } } };
    if (c.url === "/graphql" && gql(c).includes("revertPullRequest")) return { body: { data: { revertPullRequest: { revertPullRequest: { url: "https://github.com/acme/app/pull/43" } } } } };
    if (c.url === "/graphql") return { body: { data: {} } };
    return { body: {} };
  });
  try {
    const last = () => gh.calls.at(-1)!;
    await prAct({ url: URL_, action: "close" });
    assert.deepEqual([last().method, last().url, last().body], ["PATCH", "/repos/acme/app/pulls/42", { state: "closed" }]);
    await prAct({ url: URL_, action: "reopen" });
    assert.deepEqual(last().body, { state: "open" });

    await prAct({ url: URL_, action: "auto_merge", method: "rebase", head: "abc1234" });
    assert.match(gql(last()), /enablePullRequestAutoMerge/);
    assert.deepEqual(last().body!.variables, { id: "PR_1", m: "REBASE", h: "abc1234" });
    await prAct({ url: URL_, action: "auto_merge_off" });
    assert.match(gql(last()), /disablePullRequestAutoMerge/);
    await prAct({ url: URL_, action: "queue", head: "abc1234" });
    assert.match(gql(last()), /enqueuePullRequest/);
    await prAct({ url: URL_, action: "convert_draft" });
    assert.match(gql(last()), /convertPullRequestToDraft/);

    const rev = await prAct({ url: URL_, action: "revert" });
    assert.equal(rev.url, "https://github.com/acme/app/pull/43");

    await prAct({ url: URL_, action: "resolve_thread", thread: "PRRT_kwDOabc" });
    assert.match(gql(last()), /resolveReviewThread/);
    assert.deepEqual(last().body!.variables, { id: "PRRT_kwDOabc" });
    await assert.rejects(prAct({ url: URL_, action: "resolve_thread", thread: "x; drop" }), /isn't a review thread/);
    await prAct({ url: URL_, action: "reply_thread", thread: "PRRT_kwDOabc", body: "  Done in 3f2.  " });
    assert.deepEqual(last().body!.variables, { id: "PRRT_kwDOabc", b: "Done in 3f2." });
    await assert.rejects(prAct({ url: URL_, action: "reply_thread", thread: "PRRT_kwDOabc", body: "   " }), /Write the reply/);
    await prAct({ url: URL_, action: "comment", body: "Looks right." });
    assert.deepEqual([last().url, last().body], ["/repos/acme/app/issues/42/comments", { body: "Looks right." }]);

    await prAct({ url: URL_, action: "request_review", reviewers: ["maya-dev", "bad name!", "ci-bot[bot]"] });
    assert.deepEqual(last().body, { reviewers: ["maya-dev", "ci-bot[bot]"] });
    await assert.rejects(prAct({ url: URL_, action: "request_review", reviewers: ["no good"] }), /Name who/);

    await prAct({ url: URL_, action: "rerun_check", link: "https://github.com/acme/app/actions/runs/11/job/22" });
    assert.deepEqual([last().method, last().url], ["POST", "/repos/acme/app/actions/jobs/22/rerun"]);
    await assert.rejects(prAct({ url: URL_, action: "rerun_check", link: "https://evil.example/acme/app/actions/runs/1/job/2" }), /GitHub Actions/);

    // The branch: GitHub's word for it, and only a finished pull request's own.
    const del = await prAct({ url: URL_, action: "delete_branch" });
    assert.deepEqual([last().method, last().url], ["DELETE", "/repos/acme/app/git/refs/heads/friday/pricing"]);
    assert.match(del.note ?? "", /friday\/pricing/);
    await assert.rejects(prAct({ url: "nope", action: "close" }), /isn't a GitHub pull request link/);
  } finally {
    await gh.close();
  }
});

test("PR panel: a branch isn't deleted while it is in use, from a fork, or when it is the base", async () => {
  let pr: Record<string, unknown> = {};
  const gh = await standIn(() => ({ body: pr }));
  try {
    pr = { node_id: "P", state: "open", head: { ref: "feat", repo: { full_name: "acme/app" } }, base: { ref: "main", repo: { full_name: "acme/app", default_branch: "main" } } };
    await assert.rejects(prAct({ url: URL_, action: "delete_branch" }), /still in use/);
    pr = { ...pr, state: "closed", head: { ref: "feat", repo: { full_name: "someone/app" } } };
    await assert.rejects(prAct({ url: URL_, action: "delete_branch" }), /in a fork/);
    pr = { ...pr, head: { ref: "main", repo: { full_name: "acme/app" } } };
    await assert.rejects(prAct({ url: URL_, action: "delete_branch" }), /won't delete that/);
    assert.ok(!gh.calls.some((c) => c.method === "DELETE"), "nothing was deleted");
    pr = { node_id: "P", state: "open", merged: false };
    await assert.rejects(prAct({ url: URL_, action: "revert" }), /Only a merged pull request/);
  } finally {
    await gh.close();
  }
});

test("PR panel: merging keeps its head guard, and the merge answers 409 when the branch moved", async () => {
  const gh = await standIn((c) => (c.method === "PUT" && c.url.endsWith("/merge") ? { status: 409, body: { message: "Head branch was modified. Review and try the merge again." } } : { body: {} }));
  try {
    await assert.rejects(prAct({ url: URL_, action: "merge", method: "squash", head: "abc1234" }), (e: Error) => ghErrorKind(e.message) === "head");
    assert.deepEqual(gh.calls[0]!.body, { merge_method: "squash", sha: "abc1234" });
  } finally {
    await gh.close();
  }
});

test("PR panel: a check's log is read from its own job and trimmed", async () => {
  const text = ["2026-12-13T10:00:00.0000000Z start", ...Array.from({ length: 80 }, (_, i) => `2026-12-13T10:00:01.0000000Z row ${i}`), "2026-12-13T10:00:02.0000000Z ##[error]Process completed with exit code 1."].join("\n");
  const gh = await standIn((c) => (c.url.endsWith("/jobs/22/logs") ? { text } : { status: 404, body: {} }));
  try {
    const got = (await prCheckLog({ url: URL_, link: "https://github.com/acme/app/actions/runs/11/job/22" })) as { lines: string[]; more: boolean; total: number };
    assert.equal(got.lines.length, 40);
    assert.equal(got.lines.at(-1), "Error: Process completed with exit code 1.");
    assert.equal(got.more, true);
    const more = (await prCheckLog({ url: URL_, link: "https://github.com/acme/app/actions/runs/11/job/22", lines: 200 })) as { lines: string[] };
    assert.equal(more.lines.length, 82);
    assert.match(((await prCheckLog({ url: URL_, link: "https://github.com/acme/app/actions/runs/11/job/99" })) as { none: string }).none, /no log/i);
    assert.match(((await prCheckLog({ url: URL_, link: "https://vercel.com/acme/app" })) as { none: string }).none, /isn't a GitHub Actions job/);
    assert.ok(!JSON.stringify(gh.calls).includes("vercel.com"), "a link off GitHub is never fetched");
  } finally {
    await gh.close();
  }
});
