import assert from "node:assert/strict";
import { test } from "node:test";
import { canStart, deployState, guardOf, isActive, majorBumps, sessionBranch, shipNext, shipRows, shipTitle, type ShipChecks, type ShipRecord } from "../src/ship.js";
import { nextTag } from "../src/runner/ship-host.js";

const base: ShipRecord = { id: "a", mode: "pr", phase: "checks", at: 1, by: { id: "u", name: "Ada" }, lanes: ["main"], files: 2, prUrl: "https://github.com/o/r/pull/7" };
const checks = (pass: number, fail: number, pending: number, failing: string[] = []): ShipChecks => ({ pass, fail, pending, total: pass + fail + pending, failing });

test("the session's branch is named for its work, never a timestamp", () => {
  assert.equal(sessionBranch("Fix slow search on long threads!", "AbC123xyz"), "friday/fix-slow-search-on-long-threads-abc123");
  assert.equal(sessionBranch("", "zz"), "friday/change-zz");
  assert.ok(sessionBranch("x".repeat(200), "s").length < 60);
});

test("the guard catches migrations, secrets, deploy config and major upgrades, and nothing else", () => {
  assert.deepEqual(guardOf([{ path: "src/app.ts" }, { path: "README.md" }]), []);
  assert.match(guardOf([{ path: "db/migrate/2026_add.rb" }])[0]!, /migration/);
  assert.match(guardOf([{ path: "prisma/migrations/1/migration.sql" }])[0]!, /migration/);
  assert.match(guardOf([{ path: ".env.production" }])[0]!, /secret/);
  assert.match(guardOf([{ path: "certs/server.pem" }])[0]!, /secret/);
  assert.match(guardOf([{ path: ".github/workflows/ci.yml" }])[0]!, /Deploy or CI/);
  assert.match(guardOf([{ path: "vercel.json" }])[0]!, /Deploy or CI/);
  assert.match(guardOf([{ path: "infra/main.tf" }])[0]!, /Deploy or CI/);
  const patch = `--- a/package.json\n+++ b/package.json\n-    "react": "^18.2.0",\n+    "react": "^19.0.0",\n-    "zod": "^3.1.0",\n+    "zod": "^3.2.0",\n`;
  assert.deepEqual(majorBumps(patch), ["react 18 → 19"]);
  assert.match(guardOf([{ path: "package.json", patch }])[0]!, /major upgrade \(react 18 → 19\)/);
  assert.deepEqual(guardOf([{ path: "package.json", patch: patch.replace(/\^19/, "^18") }]), []);
});

test("checks running, then failing with the CI fixer on it, then passing: the card follows", () => {
  assert.deepEqual(shipNext(base, { pr: "open", checks: checks(1, 0, 2) }), { kind: "update", checks: checks(1, 0, 2) });
  const fixing = shipNext(base, { pr: "open", checks: checks(2, 1, 0, ["test"]), ci: { state: "fixing", line: "Fixing the failing test" } });
  assert.equal(fixing.kind, "update");
  assert.equal((fixing as { fixing?: string }).fixing, "Fixing the failing test");
  // The same look twice changes nothing: no event per tick.
  assert.deepEqual(shipNext({ ...base, checks: checks(1, 0, 2) }, { pr: "open", checks: checks(1, 0, 2) }), { kind: "wait" });
});

test("passing checks wait for the person's merge in pr mode, and merge by themselves only in green mode, unguarded and not a draft", () => {
  const green = checks(3, 0, 0);
  assert.equal(shipNext(base, { pr: "open", checks: green }).kind, "ready");
  assert.equal(shipNext({ ...base, mode: "green" }, { pr: "open", checks: green }).kind, "merge");
  assert.equal(shipNext({ ...base, mode: "green", guard: ["A database migration (x.sql)"] }, { pr: "open", checks: green }).kind, "ready");
  assert.equal(shipNext({ ...base, mode: "green" }, { pr: "open", checks: green, draft: true }).kind, "ready");
  // A repo with no CI at all: nothing to wait on.
  assert.equal(shipNext({ ...base, mode: "green" }, { pr: "open", checks: checks(0, 0, 0) }).kind, "merge");
  // Ready already, same counts: no new event.
  assert.equal(shipNext({ ...base, phase: "ready", checks: green }, { pr: "open", checks: green }).kind, "wait");
});

test("the CI fixer giving up stops for the person once; merged or closed on GitHub is followed", () => {
  const red = checks(2, 1, 0, ["windows"]);
  const n = shipNext(base, { pr: "open", checks: red, ci: { state: "gave-up", line: "windows failed before this change" } });
  assert.equal(n.kind, "needs");
  assert.equal((n as { needs: { kind: string } }).needs.kind, "checks");
  assert.equal(shipNext({ ...base, phase: "needs", needs: { kind: "checks", text: "x" }, checks: red }, { pr: "open", checks: red, ci: { state: "gave-up", line: "x" } }).kind, "wait");
  assert.equal(shipNext(base, { pr: "merged", checks: red }).kind, "merged");
  assert.equal(shipNext(base, { pr: "closed", checks: red }).kind, "closed");
});

test("what can start again, and what the watcher still looks at", () => {
  assert.ok(canStart(null));
  assert.ok(!canStart(base));
  assert.ok(canStart({ ...base, phase: "needs" }));
  assert.ok(canStart({ ...base, phase: "undone" }));
  assert.ok(canStart({ ...base, phase: "merged", deploys: [{ env: "Production", state: "success" }] }));
  assert.ok(!canStart({ ...base, phase: "merged", deploys: [{ env: "Production", state: "pending" }] }));
  assert.ok(isActive({ ...base, phase: "merged" }));
  assert.ok(!isActive({ ...base, phase: "live" }));
  assert.equal(deployState([]), "none");
  assert.equal(deployState([{ env: "Preview", state: "success" }, { env: "Production", state: "pending" }]), "pending");
  assert.equal(deployState([{ env: "Production", state: "failure" }]), "failure");
});

test("the card's rows say each step in plain words", () => {
  const rows = shipRows({ ...base, lanes: ["main", "l2"], files: 3, checks: checks(2, 0, 1) });
  assert.equal(rows[0]!.words, "Brought 2 agents' work together");
  assert.equal(rows[1]!.words, "Opened PR #7");
  assert.deepEqual(rows[2], { mark: "working", words: "Checks", right: "2 of 3" });
  assert.equal(shipTitle({ ...base, phase: "ready" }), "Ready to merge");
  const main = shipRows({ ...base, mode: "main", prUrl: undefined, phase: "merged", sha: "abcdef123", merged: { sha: "abcdef123", at: 2, by: "Ada" } });
  assert.equal(main[1]!.words, "Pushed to main");
  assert.equal(shipTitle({ ...base, mode: "main", prUrl: undefined, phase: "merged" }), "Pushed to main");
  const waiting = shipRows({ ...base, waiting: ["l3"] });
  assert.equal(waiting[1]!.words, "1 agent still working");
});

test("a release's tag: package.json's version when ahead, else the last tag's patch plus one", () => {
  assert.equal(nextTag("v0.4.17", "0.4.17"), "v0.4.18");
  assert.equal(nextTag("v0.4.17", "0.5.0"), "v0.5.0");
  assert.equal(nextTag("", "1.2.3"), "v1.2.3");
  assert.equal(nextTag("", ""), "v0.1.0");
  assert.equal(nextTag("1.0.0", ""), "1.0.1");
});

// ── The button's words (ship-plan.ts): what a press would do, said before it is pressed ──
import { shipButton, shipPlan } from "../src/ship-plan.js";
import type { SessionState } from "../src/session/projection.js";

const st = (o: { main?: { files: string[]; seq?: number; running?: boolean }; l2?: { files: string[]; seq?: number; running?: boolean }; ship?: ShipRecord | null }): SessionState =>
  ({
    lanes: o.l2 ? [{ id: "l2", name: "Tests" }] : [],
    engines: { main: { tool: "claude" }, ...(o.l2 ? { l2: { tool: "codex" } } : {}) },
    diffs: Object.fromEntries(
      (["main", "l2"] as const)
        .filter((k) => o[k]?.files.length)
        .map((k) => [k, { seq: o[k]!.seq ?? 5, base: "x", files: o[k]!.files.map((path) => ({ path, status: "modified", additions: 1, deletions: 0, patch: "" })) }]),
    ),
    run: { status: o.main?.running ? "running" : "idle", sinceSeq: 0 },
    laneRuns: o.l2 ? { l2: { status: o.l2.running ? "running" : "idle", sinceSeq: 0 } } : {},
    ship: o.ship ?? null,
  }) as unknown as SessionState;

test("the button says what a press does: Ship, Ship when done, Update PR, Update when done, or nothing", () => {
  assert.deepEqual(shipButton(st({ main: { files: ["a.ts", "b.ts"] } }), "pr"), { label: "Ship", tip: "Ships 2 files as a pull request", partial: false });
  assert.equal(shipButton(st({ main: { files: ["a.ts"] }, l2: { files: ["t.ts"] } }), "green").tip, "Ships 2 files from 2 agents as a pull request that merges when checks pass");
  const busy = shipButton(st({ main: { files: ["a.ts"] }, l2: { files: [], running: true } }), "pr");
  assert.equal(busy.label, "Ship when done");
  assert.equal(busy.tip, "Waits for Tests, then ships as a pull request");
  assert.equal(busy.partial, true, "Ship what's ready is offered: the lead is done");
  const open: ShipRecord = { ...base, phase: "ready", shipped: { main: 5 } };
  assert.equal(shipButton(st({ main: { files: ["a.ts"], seq: 5 }, ship: open }), "pr").label, null, "nothing new since the pull request opened");
  assert.deepEqual(shipButton(st({ main: { files: ["a.ts"], seq: 9 }, ship: open }), "pr"), { label: "Update PR", tip: "Adds 1 file to the open pull request", partial: false });
  assert.equal(shipButton(st({ main: { files: ["a.ts"], seq: 9, running: true }, ship: open }), "pr").label, "Update when done");
  assert.equal(shipButton(st({ main: { files: ["a.ts"], seq: 9 }, ship: { ...open, phase: "merging" } }), "pr").label, null, "never while it merges");
  assert.equal(shipButton(st({ main: { files: ["a.ts"], seq: 9 }, ship: { ...open, phase: "queued" } }), "pr").label, null, "the card has it while it waits");
  assert.equal(shipButton(st({}), "pr").label, null, "no change, no button");
  assert.deepEqual(shipPlan(st({ main: { files: ["a.ts"], seq: 9 }, ship: open })).changed, ["main"]);
});

test("the card's words for the new states", () => {
  assert.equal(shipTitle({ ...base, phase: "queued", who: ["Tests"] }), "Ships when the agents finish");
  assert.equal(shipTitle({ ...base, phase: "queued", update: true }), "Updates the PR when the agents finish");
  assert.equal(shipTitle({ ...base, phase: "queued", update: true, asked: { lane: "main", seq: 1, why: "checks" } }), "The agent is fixing it");
  assert.equal(shipTitle({ ...base, mode: "green" }), "Merges when checks pass");
  assert.equal(shipTitle({ ...base }), "Checks running");
  assert.deepEqual(shipRows({ ...base, phase: "queued", who: ["Tests"] }), [{ mark: "working", words: "Waiting for Tests" }]);
  assert.equal(shipRows({ ...base, updates: 2 })[1]!.right, "2 updates");
  const clash = shipNext(base, { pr: "open", checks: checks(2, 0, 0), mergeable: "CONFLICTING" });
  assert.equal(clash.kind, "needs");
  assert.match((clash as { needs: { text: string } }).needs.text, /clashes with main/);
});
