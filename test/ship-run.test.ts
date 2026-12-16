import assert from "node:assert/strict";
import test from "node:test";
import { Redis } from "ioredis";
import { shipRun } from "../src/ship-run.js";
import type { ShipRecord } from "../src/ship.js";

// ship-run.ts on its own: a stand-in session (state, events), a stand-in core that applies copies and commits, a stand-in GitHub.
// Covers what the single-agent e2e (local-ship.spec.ts) doesn't: several agents in one change, one still working, two agents
// clashing, a failed proof, a guarded change in a merge-on-green project, and a folder with no GitHub remote.

const ada = { id: "u-ada", name: "Ada", role: "owner" as const };
const diff = (seq: number, ...paths: string[]) => ({ seq, base: "x", files: paths.map((p) => ({ path: p, status: "modified" as const, additions: 1, deletions: 0, patch: "" })) });

type Lane = { id: string; name: string; copy?: boolean; running?: boolean; files: string[]; verdict?: string; conflict?: string[] };

function world(lanes: Lane[], o: { github?: string; branch?: string; mergeable?: string; status?: Record<string, unknown> } = {}) {
  const events: { seq: number; ts: number; lane?: string; actor: { id: string; name: string; kind: string }; body: Record<string, unknown> }[] = [];
  let seq = 10;
  const push = (body: Record<string, unknown>, lane = "main", kind = "system") => (events.push({ seq: ++seq, ts: seq, lane, actor: { id: "x", name: "x", kind }, body }), seq);
  push({ type: "instruction", text: "Make search fast", interrupt: false }, "main", "human");
  for (const l of lanes) if (l.verdict) push({ type: "proof.verdict", run: 1, phase: l.verdict }, l.id);
  const state = {
    title: "Fast search",
    run: { status: "idle" } as { status: string },
    ship: null as ShipRecord | null,
    lanes: lanes.filter((l) => l.id !== "main").map((l) => ({ id: l.id, name: l.name })),
    diffs: Object.fromEntries(lanes.filter((l) => l.files.length).map((l) => [l.id, diff(5, ...l.files)])),
    engines: Object.fromEntries(lanes.map((l) => [l.id, l.copy ? { copyOf: "/repo", tool: "claude" } : { tool: "claude" }])),
    laneRuns: Object.fromEntries(lanes.filter((l) => l.id !== "main").map((l) => [l.id, { status: l.running ? "running" : "idle" }])),
    members: { [ada.id]: { role: "owner", name: "Ada" } },
  };
  state.run.status = lanes.find((l) => l.id === "main")?.running ? "running" : "idle";
  const calls: { core: Record<string, unknown>[]; host: Record<string, unknown>[] } = { core: [], host: [] };
  const store = {
    state: async () => state,
    events: async () => events,
    append: async (_sid: string, _who: unknown, body: { type: string; ship: ShipRecord }) => {
      state.ship = body.ship;
      return push(body);
    },
  };
  const core = {
    handle: async (_sid: string, _m: unknown, cmd: Record<string, unknown>) => {
      calls.core.push(cmd);
      if (cmd.type === "folder.apply") {
        const l = lanes.find((x) => x.id === cmd.lane)!;
        return { ok: true, seq: push({ type: "folder.applied", conflicts: l.conflict ?? [] }) };
      }
      if (cmd.type === "instruct") return { ok: true, seq: push({ type: "instruction", text: cmd.text, interrupt: false }, (cmd.lane as string) ?? "main", "human") };
      if (cmd.type === "folder.switch" || cmd.type === "folder.git") return { ok: true, seq: push({ type: "x" }) };
      if (cmd.type === "folder.commit") {
        const pr = cmd.pr ? { prUrl: `https://github.com/${o.github}/pull/9`, prCreated: true, base: "main" } : {};
        return { ok: true, seq: push({ type: "folder.committed", sha: "abc1234", branch: cmd.branch ?? o.branch ?? "main", pushed: !!(cmd.push || cmd.pr), ...pr }) };
      }
      return { ok: false, error: "?" };
    },
  };
  const openFolder = async (_sid: string, req: { op: string }) => {
    if (req.op === "remote") return { output: JSON.stringify({ github: o.github ?? null, branch: o.branch ?? "main" }), where: { cwd: "/repo" } };
    if (req.op === "branches") return { output: JSON.stringify({ current: o.branch ?? "main" }) };
    if (req.op === "status") return { output: JSON.stringify(o.status ?? { branch: o.branch ?? "main", staged: [], unstaged: [], untracked: [] }) };
    if (req.op === "log") return { output: JSON.stringify({ commits: [{ subject: "Add the index" }] }) };
    return { output: "" };
  };
  const host = async (method: string, p: Record<string, unknown>) => {
    calls.host.push({ method, ...p });
    if (p.do === "default") return { branch: "main" };
    if (p.do === "pr") return { state: "open", head: "h", ...(o.mergeable ? { mergeable: o.mergeable } : {}) };
    if (p.do === "checks") return { total: 2, counts: { pass: 2, fail: 0, pending: 0 }, failing: [] };
    if (p.do === "deploys") return { deploys: [] };
    return {};
  };
  /** An agent's turn: it starts or ends, and (ending) leaves a change of its own. */
  const turn = (lane: string, running: boolean, files?: string[]) => {
    if (lane === "main") state.run.status = running ? "running" : "idle";
    else (state.laneRuns as Record<string, { status: string }>)[lane] = { status: running ? "running" : "idle" };
    if (!running) {
      push({ type: "run.ended" }, lane);
      if (files) (state.diffs as Record<string, unknown>)[lane] = diff(++seq, ...files);
    }
  };
  return { state, events, calls, store, core, openFolder, host, turn };
}

async function setup(t: import("node:test").TestContext, w: ReturnType<typeof world>) {
  const redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
  const prefix = `shiptest:${Math.random().toString(36).slice(2, 10)}:`;
  t.after(async () => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    redis.disconnect();
  });
  const watched: unknown[] = [];
  const ci = { watch: async (p: unknown) => (watched.push(p), {} as never), store: { get: async () => null } as never };
  const r = shipRun({ redis, prefix, store: w.store as never, core: w.core as never, host: w.host as never, openFolder: w.openFolder as never, ci, invite: () => "inv" });
  return { r, redis, prefix, watched };
}

test("three agents, two in copies of their own: each copy brought in, one change with every file, one pull request on the session's branch", async (t) => {
  const w = world(
    [
      { id: "main", name: "Lead", files: ["src/search.ts"] },
      { id: "l2", name: "Tests", copy: true, files: ["test/search.test.ts"] },
      { id: "l3", name: "Docs", copy: true, files: ["README.md", "src/search.ts"] },
    ],
    { github: "o/r" },
  );
  const { r, watched } = await setup(t, w);
  const out = await r.start("s1", ada);
  assert.ok(out.ok);
  assert.deepEqual(w.calls.core.filter((c) => c.type === "folder.apply").map((c) => c.lane), ["l2", "l3"], "the two copies brought in, the lead's own folder not");
  const commit = w.calls.core.find((c) => c.type === "folder.commit")!;
  assert.deepEqual([...(commit.only as string[])].sort(), ["README.md", "src/search.ts", "test/search.test.ts"], "every agent's files, once each");
  assert.equal(commit.pr, true);
  assert.match(String(commit.branch), /^friday\/fast-search-s1/, "one branch named for the session");
  assert.equal(out.ship.phase, "checks");
  assert.equal(out.ship.lanes.length, 3);
  assert.equal(out.ship.files, 3);
  assert.equal(watched.length, 1, "the CI fixer watches it");
  // The watcher: checks pass, a pull request mode waits for the person.
  await r.tickOne("s1");
  assert.equal(w.state.ship!.phase, "ready");
  assert.ok(!w.calls.host.some((c) => c.do === "merge"), "nothing merged without the press");
});

test("one agent still working: Ship what's ready sends the finished work now and says who ships next", async (t) => {
  const w = world(
    [
      { id: "main", name: "Lead", files: ["a.ts"] },
      { id: "l2", name: "Slow", copy: true, running: true, files: ["b.ts"] },
    ],
    { github: "o/r" },
  );
  const { r } = await setup(t, w);
  const ready = await r.start("s1", ada, { ready: true });
  assert.ok(ready.ok);
  assert.deepEqual(ready.ship.lanes, ["main"]);
  assert.deepEqual(ready.ship.waiting, ["l2"]);
  assert.deepEqual(w.calls.core.find((c) => c.type === "folder.commit")!.only, ["a.ts"], "only the finished agent's files");
});

test("two agents changed the same lines: it stops for the person, naming the files, and commits nothing", async (t) => {
  const w = world(
    [
      { id: "main", name: "Lead", files: ["a.ts"] },
      { id: "l2", name: "Other", copy: true, files: ["a.ts"], conflict: ["a.ts"] },
    ],
    { github: "o/r" },
  );
  const { r } = await setup(t, w);
  const out = await r.start("s1", ada);
  assert.ok(out.ok);
  assert.equal(out.ship.phase, "needs");
  assert.equal(out.ship.needs!.kind, "conflict");
  assert.deepEqual(out.ship.needs!.files, ["a.ts"]);
  assert.ok(!w.calls.core.some((c) => c.type === "folder.commit"));
  // Put away, and it can start again.
  assert.ok((await r.dismiss("s1", ada)).ok);
  assert.equal(w.state.ship!.phase, "closed");
});

test("a failed proof stops for the person; Ship anyway goes past it", async (t) => {
  const w = world([{ id: "main", name: "Lead", files: ["a.ts"], verdict: "failed" }], { github: "o/r" });
  const { r } = await setup(t, w);
  const out = await r.start("s1", ada);
  assert.ok(out.ok);
  assert.equal(out.ship.needs?.kind, "proof");
  const forced = await r.start("s1", ada, { force: true });
  assert.ok(forced.ok);
  assert.equal(forced.ship.phase, "checks");
});

test("merge on green merges a clean change by itself, and never a guarded one", async (t) => {
  const clean = world([{ id: "main", name: "Lead", files: ["src/a.ts"] }], { github: "o/r" });
  const a = await setup(t, clean);
  await a.r.setMode("s1", "green");
  assert.ok((await a.r.start("s1", ada)).ok);
  await a.r.tickOne("s1");
  assert.ok(clean.calls.host.some((c) => c.do === "merge"), "merged once checks passed");
  assert.equal(clean.state.ship!.phase, "merged");
  assert.equal(clean.state.ship!.merged!.by, "Friday");

  const guarded = world([{ id: "main", name: "Lead", files: ["db/migrations/001_add.sql"] }], { github: "o/r" });
  const b = await setup(t, guarded);
  await b.r.setMode("s1", "green");
  const out = await b.r.start("s1", ada);
  assert.ok(out.ok);
  assert.match(out.ship.guard![0]!, /migration/);
  await b.r.tickOne("s1");
  assert.equal(guarded.state.ship!.phase, "ready", "it waits for the person");
  assert.ok(!guarded.calls.host.some((c) => c.do === "merge"));
});

test("straight to main: pushed with no pull request; a guarded change, or a folder on another branch, goes up as a pull request instead", async (t) => {
  const plain = world([{ id: "main", name: "Lead", files: ["src/a.ts"] }], { github: "o/r" });
  const a = await setup(t, plain);
  await a.r.setMode("s1", "main");
  const out = await a.r.start("s1", ada);
  assert.ok(out.ok);
  assert.equal(out.ship.phase, "merged");
  const c = plain.calls.core.find((x) => x.type === "folder.commit")!;
  assert.equal(c.push, true);
  assert.equal(c.pr, undefined);

  const secret = world([{ id: "main", name: "Lead", files: [".env.production"] }], { github: "o/r" });
  const b = await setup(t, secret);
  await b.r.setMode("s1", "main");
  const g = await b.r.start("s1", ada);
  assert.ok(g.ok);
  assert.equal(g.ship.phase, "checks");
  assert.equal(g.ship.mode, "pr");
  assert.match(g.ship.note!, /always waits for you/);

  const other = world([{ id: "main", name: "Lead", files: ["src/a.ts"] }], { github: "o/r", branch: "feature" });
  const d = await setup(t, other);
  await d.r.setMode("s1", "main");
  const f = await d.r.start("s1", ada);
  assert.ok(f.ok);
  assert.match(f.ship.note!, /on feature, not main/);
  assert.equal(other.calls.core.find((x) => x.type === "folder.commit")!.branch, "feature", "the folder's own branch, not a new one");
});

test("no GitHub remote: committed here and said plainly; nothing shipping is nothing to ship", async (t) => {
  const w = world([{ id: "main", name: "Lead", files: ["a.ts"] }]);
  const { r } = await setup(t, w);
  const out = await r.start("s1", ada);
  assert.ok(out.ok);
  assert.equal(out.ship.phase, "merged");
  assert.match(out.ship.note!, /no GitHub remote/);
  const none = world([{ id: "main", name: "Lead", files: [] }], { github: "o/r" });
  const n = await setup(t, none);
  const e = await n.r.start("s1", ada);
  assert.equal(e.ok, false);
});

test("two looks at once merge once: the route's look after a press and the watcher's tick share one", async (t) => {
  const w = world([{ id: "main", name: "Lead", files: ["src/a.ts"] }], { github: "o/r" });
  const { r } = await setup(t, w);
  await r.setMode("s1", "green");
  assert.ok((await r.start("s1", ada)).ok);
  await Promise.all([r.tickOne("s1"), r.tickOne("s1"), r.tick()]);
  assert.equal(w.calls.host.filter((c) => c.do === "merge").length, 1);
  assert.equal(w.state.ship!.phase, "merged");
});

test("Ship while an agent works: it waits for it (Ship when done), then ships everything by itself once it finishes", async (t) => {
  const w = world(
    [
      { id: "main", name: "Lead", files: ["a.ts"] },
      { id: "l2", name: "Tests", running: true, files: [] },
    ],
    { github: "o/r" },
  );
  const { r } = await setup(t, w);
  const q = await r.start("s1", ada);
  assert.ok(q.ok);
  assert.equal(q.ship.phase, "queued");
  assert.deepEqual(q.ship.who, ["Tests"]);
  assert.ok(!w.calls.core.some((c) => c.type === "folder.commit"), "nothing committed while it works");
  await r.tickOne("s1");
  assert.equal(w.state.ship!.phase, "queued", "still waiting");
  w.turn("l2", false, ["test/a.test.ts"]);
  await r.tickOne("s1");
  assert.equal(w.state.ship!.phase, "checks");
  assert.deepEqual([...(w.calls.core.find((c) => c.type === "folder.commit")!.only as string[])].sort(), ["a.ts", "test/a.test.ts"], "both agents' work, in one change");
});

test("Cancel stops a ship waiting on agents; a queued update goes back to its pull request as it was", async (t) => {
  const w = world([{ id: "main", name: "Lead", files: ["a.ts"], running: true }], { github: "o/r" });
  const { r } = await setup(t, w);
  assert.equal((await r.start("s1", ada)).ok, true);
  assert.equal(w.state.ship!.phase, "queued");
  assert.ok((await r.cancel("s1", ada)).ok);
  assert.equal(w.state.ship!.phase, "closed");
});

test("Ship again while the pull request is open: the new work goes onto the same branch and pull request, and its checks start again", async (t) => {
  const w = world([{ id: "main", name: "Lead", files: ["a.ts"] }], { github: "o/r" });
  const { r } = await setup(t, w);
  const first = await r.start("s1", ada);
  assert.ok(first.ok);
  const branch = first.ship.branch;
  await r.tickOne("s1");
  assert.equal(w.state.ship!.phase, "ready");
  // Nothing new since: nothing to send.
  const none = await r.start("s1", ada);
  assert.equal(none.ok, false);
  assert.match((none as { error: string }).error, /nothing new/);
  // The agent's next turn.
  w.turn("main", false, ["a.ts", "b.ts"]);
  const up = await r.start("s1", ada);
  assert.ok(up.ok);
  assert.equal(up.ship.phase, "checks");
  assert.equal(up.ship.updates, 1);
  assert.equal(up.ship.prUrl, first.ship.prUrl, "the same pull request");
  assert.equal(up.ship.checks, undefined, "its checks read afresh");
  const commits = w.calls.core.filter((c) => c.type === "folder.commit");
  assert.equal(commits.length, 2);
  assert.equal(commits[1]!.branch, branch);
  assert.equal(commits[1]!.push, true);
  assert.equal(commits[1]!.pr, undefined, "no second pull request");
});

test("checks the CI fixer gave up on: Ask the agent hands them over, and the pull request updates itself when its turn ends", async (t) => {
  const w = world([{ id: "main", name: "Lead", files: ["a.ts"] }], { github: "o/r" });
  const { r } = await setup(t, w);
  const first = await r.start("s1", ada);
  assert.ok(first.ok);
  w.state.ship = { ...first.ship, phase: "needs", checks: { pass: 1, fail: 1, pending: 0, total: 2, failing: ["windows"] }, needs: { kind: "checks", text: "windows failed" } };
  const asks = await r.asks();
  assert.deepEqual(asks[0]!.choices.map((c) => c.label), ["Ask the agent", "Leave it"], "the Inbox offers the same");
  const a = await r.askAgent("s1", ada);
  assert.ok(a.ok);
  assert.equal(a.ship.phase, "queued");
  assert.equal(a.ship.asked!.why, "checks");
  const told = w.calls.core.find((c) => c.type === "instruct")!;
  assert.match(String(told.text), /checks are failing: windows/);
  // Its turn hasn't run yet: nothing goes.
  await r.tickOne("s1");
  assert.equal(w.state.ship!.phase, "queued");
  w.turn("main", false, ["a.ts"]);
  await r.tickOne("s1");
  assert.equal(w.state.ship!.phase, "checks");
  assert.equal(w.state.ship!.updates, 1);
});

test("main moved under the pull request and clashes: it stops for the person, once, and Ask the agent hands the merge over", async (t) => {
  const w = world([{ id: "main", name: "Lead", files: ["a.ts"] }], { github: "o/r", mergeable: "CONFLICTING" });
  const { r } = await setup(t, w);
  assert.ok((await r.start("s1", ada)).ok);
  await r.tickOne("s1");
  assert.equal(w.state.ship!.phase, "needs");
  assert.equal(w.state.ship!.needs!.kind, "conflict");
  const n = w.events.length;
  await r.tickOne("s1");
  assert.equal(w.events.length, n, "said once, not every look");
  const a = await r.askAgent("s1", ada);
  assert.ok(a.ok);
  assert.match(String(w.calls.core.find((c) => c.type === "instruct")!.text), /Merge origin\/main into it/);
  // The agent committed the merge itself: nothing new in the folder, the branch is pushed as it is.
  w.turn("main", false);
  await r.tickOne("s1");
  assert.ok(w.calls.core.some((c) => c.type === "folder.git" && c.action === "push"));
  assert.equal(w.state.ship!.phase, "checks");
});

test("after the merge the folder goes back to main, up to date; with unshipped changes it is left on the branch", async (t) => {
  // The agent worked on a branch of the session's own (friday/x), now merged; the folder is on it with nothing left over.
  const clean = world([{ id: "main", name: "Lead", files: ["a.ts"] }], { github: "o/r", branch: "friday/x", status: { branch: "friday/x", staged: [], unstaged: [], untracked: [] } });
  const a = await setup(t, clean);
  const s1 = await a.r.start("s1", ada);
  assert.ok(s1.ok);
  assert.equal(s1.ship.branch, "friday/x");
  clean.state.ship = { ...s1.ship, phase: "merged", merged: { sha: "m1", at: Date.now(), by: "Ada" } };
  await a.r.tickOne("s1");
  assert.deepEqual(clean.calls.core.filter((c) => c.type === "folder.switch" || c.type === "folder.git").map((c) => (c.type === "folder.switch" ? `switch ${c.branch}` : c.action)), ["switch main", "pull"]);
  assert.deepEqual(clean.state.ship!.folder, { back: true, text: "Back on main, up to date" });

  const dirty = world([{ id: "main", name: "Lead", files: ["a.ts"] }], { github: "o/r", branch: "friday/x", status: { branch: "friday/x", staged: [], unstaged: [{ path: "c.ts" }], untracked: [] } });
  const c = await setup(t, dirty);
  dirty.state.ship = { ...s1.ship, branch: "friday/x", phase: "merged", merged: { sha: "m1", at: Date.now(), by: "Ada" } };
  await c.r.tickOne("s1");
  assert.ok(!dirty.calls.core.some((x) => x.type === "folder.switch"), "never switched with unshipped work in it");
  assert.equal(dirty.state.ship!.folder!.back, false);
  assert.match(dirty.state.ship!.folder!.text, /changes not shipped/);
});
