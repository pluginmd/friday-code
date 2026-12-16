// Honest proof (agent gaps, 2026-12-12): Verified only when everything it set out to check ran; old failures not held against the
// agent; part of the suite never stands for the whole; weakened checks prove nothing; projects with no tests are told so; a copy
// never lands under an agent mid-edit; and a hub's parts are checked together before they are committed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkNeed } from "../src/check-need.js";
import { commandFor } from "../src/claims.js";
import { Hubs, TOGETHER, togetherChecks } from "../src/hubs.js";
import { narrowTestRun, typeErrorsElsewhere, typeErrorFiles, weakenedChecks } from "../src/proof-honesty.js";
import { decide, type VerifyCheck } from "../src/verdict.js";
import type { DiffFile, HubTask, SessionEvent } from "../src/types.js";

const chk = (kind: VerifyCheck["kind"], o: Partial<VerifyCheck> = {}): VerifyCheck => ({ kind, command: kind === "tests" ? "npm test" : "npm run build", by: "friday", ok: true, ran: true, tail: "", ...o });

test("Verified only when everything it set out to check ran: a passing build says nothing of tests that couldn't start", () => {
  const d = decide({ claims: [], agent: [], friday: [chk("build"), chk("tests", { ok: false, ran: false, why: "timed out" })], tries: 1 });
  assert.equal(d.phase, "unproven");
  assert.match(d.why!, /couldn't run: timed out/);
  assert.equal(decide({ claims: [], agent: [], friday: [chk("build"), chk("tests")], tries: 1 }).phase, "verified");
});

test("failures that were there before it started are shown, not held against it", () => {
  const d = decide({ claims: [], agent: [], friday: [chk("tests", { ok: false, preOnly: true, pre: ["a", "b"] })], tries: 1 });
  assert.deepEqual(d, { phase: "verified", why: "2 tests were failing before it", send: false });
  const types = decide({ claims: [], agent: [], friday: [chk("tests"), chk("types", { ok: false, preOnly: true })], tries: 1 });
  assert.equal(types.why, "type errors elsewhere were there before it");
  // One new failure among old ones is still a failure, sent back.
  assert.equal(decide({ claims: [], agent: [], friday: [chk("tests", { ok: false })], tries: 1 }).phase, "failed");
});

test("its run of one test file never stands for the suite: Friday's whole run counts, or nothing does", () => {
  const own = chk("tests", { by: "agent", command: "npx vitest run src/cart.test.ts", narrow: true });
  assert.equal(decide({ claims: [], agent: [own], friday: [chk("tests", { ok: false, ran: false, why: "not installed" })], tries: 1 }).phase, "unproven");
  assert.equal(decide({ claims: [], agent: [own], friday: [chk("tests", { ok: false })], tries: 1 }).phase, "failed");
  // Its claim is still backed by what it ran.
  assert.equal(decide({ claims: [{ kind: "tests", words: "tests pass" }], agent: [own], friday: [chk("tests")], tries: 1 }).phase, "verified");
});

test("which test commands run only part of the suite", () => {
  for (const c of ["npx vitest run src/cart.test.ts", "npm test -- src/cart", "jest -t 'adds to cart'", "pytest tests/test_cart.py", "pytest -k cart", "go test ./pkg/cart", "go test -run TestCart ./...", "cargo test cart::adds", "npx playwright test --grep checkout", "bundle exec rspec spec/cart_spec.rb", "node --test test/cart.test.ts"])
    assert.equal(narrowTestRun(c), true, c);
  for (const c of ["npm test", "pnpm test", "yarn test 2>&1 | tail -40", "npx vitest run", "pytest", "pytest -q", "go test ./...", "cargo test", "npm run test:unit"])
    assert.equal(narrowTestRun(c), false, c);
});

test("a change that weakens its own checks is Not proven by them passing, and says how", () => {
  const f = (path: string, patch: string, o: Partial<DiffFile> = {}): DiffFile => ({ path, status: "modified", additions: 1, deletions: 1, patch, ...o }) as DiffFile;
  const w = weakenedChecks([f("src/cart.test.ts", "@@\n-  it('adds', () => {\n+  it.skip('adds', () => {"), f("src/cart.ts", "@@\n+const x = 1;")]);
  assert.deepEqual(w, ["Switched off a test in src/cart.test.ts"]);
  assert.deepEqual(weakenedChecks([f("src/cart.ts", "@@\n+export const total = 2;")]), []);
  const d = decide({ claims: [], agent: [], friday: [chk("tests")], tries: 1, weakened: w });
  assert.deepEqual(d, { phase: "unproven", why: "switched off a test in src/cart.test.ts", send: false });
});

test("type errors only in files it never touched were there before it", () => {
  const out = "src/old.ts(3,4): error TS2322: Type 'string' is not assignable to type 'number'.\nsrc/legacy/x.tsx:9:1 - error TS7006: Parameter 'a' implicitly has an 'any' type.\n";
  assert.deepEqual(typeErrorFiles(out), ["src/old.ts", "src/legacy/x.tsx"]);
  assert.equal(typeErrorsElsewhere(out, ["src/cart.ts"]), true);
  assert.equal(typeErrorsElsewhere(out, ["src/old.ts"]), false);
  assert.equal(typeErrorsElsewhere("Found 0 errors", ["src/cart.ts"]), false, "no errors named: can't be said, so held against it");
});

test("typed code changed and a type check there: it runs too", () => {
  const files = [{ path: "src/cart.ts", additions: 3, deletions: 1, patch: "@@\n+const a: number = 1;" }];
  assert.deepEqual(checkNeed({ files, claims: [], tree: "t", hasTests: true, hasTypes: true }).kinds, ["tests", "types"]);
  assert.deepEqual(checkNeed({ files, claims: [], tree: "t", hasTests: true, hasTypes: false }).kinds, ["tests"]);
  assert.deepEqual(checkNeed({ files: [{ path: "README.md", additions: 3, deletions: 0, patch: "@@\n+hi" }], claims: [], tree: "t", hasTests: true, hasTypes: true }).kinds, []);
  // No tests, but types: the type check still runs (the card also says there are no tests).
  assert.deepEqual(checkNeed({ files, claims: [], tree: "t", hasTests: false, hasTypes: true }).kinds, ["types"]);
});

test("test commands for more stacks", () => {
  const at = (...files: string[]) => (f: string) => files.includes(f);
  assert.equal(commandFor("tests", null, at("Gemfile", "spec")), "bundle exec rspec");
  assert.equal(commandFor("tests", null, at("Gemfile", "bin/rails")), "bin/rails test");
  assert.equal(commandFor("tests", null, at("gradlew")), "./gradlew test");
  assert.equal(commandFor("tests", null, at("pom.xml")), "mvn -q test");
  assert.equal(commandFor("tests", null, at("mix.exs")), "mix test");
  assert.equal(commandFor("tests", null, at("deno.json")), "deno test");
  assert.equal(commandFor("tests", null, at("Package.swift")), "swift test");
  assert.equal(commandFor("tests", null, at("phpunit.xml")), "vendor/bin/phpunit");
  assert.equal(commandFor("tests", JSON.stringify({ scripts: { test: "vitest run" } }), at("pnpm-lock.yaml", "Gemfile")), "pnpm test", "package.json's own first");
});

// ── A hub's parts, checked together ──
const task = (id: string, check?: string): HubTask => ({ id, title: `Part ${id}`, instruction: "", files: [], dependsOn: [], tier: "standard", ...(check ? { check } : {}) }) as unknown as HubTask;

test("the checks the whole is held to: each part's own and the project's tests, each once", () => {
  assert.deepEqual(togetherChecks([task("a", "npm test"), task("b", "npm run lint"), task("c")], "npm test"), ["npm test", "npm run lint"]);
  assert.deepEqual(togetherChecks([], ""), []);
});

function hubWorld(exits: number[]) {
  const events: SessionEvent[] = [];
  const shells: string[] = [];
  const commits: unknown[] = [];
  let seq = 0;
  const push = (body: SessionEvent["body"]) => (events.push({ seq: ++seq, at: Date.now(), actor: { kind: "system", id: "friday", name: "Friday" }, body } as unknown as SessionEvent), { ok: true as const, seq });
  push({ type: "hub.planned", id: "h1", goal: "Add a cart", tasks: [], width: 2, tools: [], by: "u1" } as SessionEvent["body"]);
  const state = () => ({ ownerId: "u1", members: { u1: { name: "Ada", role: "owner" } }, options: {}, hub: { id: "h1", goal: "Add a cart", status: "merging", tasks: [task("a", "npm test"), task("b")], runs: { a: { status: "done", lane: "l2" }, b: { status: "done", lane: "l3" } } } });
  const hubs = new Hubs({
    store: { state: async () => state(), events: async () => events, append: async (_s: string, _a: unknown, body: SessionEvent["body"]) => push(body) } as never,
    bus: { wake: async () => {} } as never,
    core: { handle: async (_s: string, _m: unknown, cmd: { type: string }) => (commits.push(cmd), cmd.type === "folder.commit" ? push({ type: "folder.committed", sha: "abc1234", files: 2, message: "x", prUrl: "https://github.com/o/r/pull/7" } as SessionEvent["body"]) : { ok: true }) } as never,
    llm: async () => null,
    folder: async (_s, req) => {
      shells.push((req as { command: string }).command);
      return { output: `$ ${(req as { command: string }).command}\n(exited ${exits.shift() ?? 0})\nFAIL src/cart.test.ts` };
    },
    starter: async () => ({ lane: "x" }),
    tools: async () => [],
    plan: async () => "basic" as never,
    testCommand: async () => "npm test",
  });
  return { hubs: hubs as unknown as { together(sid: string): Promise<void> }, events, shells, commits };
}

test("a hub's parts that fail together go to the main agent, twice at most, and are never pushed broken", async () => {
  const w = hubWorld([1, 1, 1]);
  await w.hubs.together("s1");
  const asks = () => w.events.filter((e) => e.body.type === "instruction" && e.body.text.startsWith(TOGETHER));
  assert.equal(asks().length, 1, "the main agent is told what failed");
  assert.match((asks()[0]!.body as { text: string }).text, /`npm test` fails \(exit 1\)[\s\S]*FAIL src\/cart\.test\.ts/);
  assert.equal(w.commits.length, 0, "nothing committed yet");
  await w.hubs.together("s1");
  assert.equal(asks().length, 2);
  await w.hubs.together("s1");
  assert.equal(asks().length, 2, "not a third time");
  assert.equal(w.commits.length, 0, "never committed or pushed broken");
  const ended = w.events.find((e) => e.body.type === "hub.ended")!.body as { why?: string; prUrl?: string };
  assert.match(ended.why!, /still fails with every part together/);
  assert.equal(ended.prUrl, undefined);
});

test("a hub's parts that pass together are committed as one pull request", async () => {
  const w = hubWorld([0]);
  await w.hubs.together("s1");
  assert.deepEqual(w.shells, ["npm test"], "each check once");
  assert.equal((w.commits[0] as { type: string }).type, "folder.commit");
  assert.equal((w.events.find((e) => e.body.type === "hub.ended")!.body as { prUrl?: string }).prUrl, "https://github.com/o/r/pull/7");
});

test("a test that failed once and passed when Friday ran it again is flaky: Verified, and said so", () => {
  const d = decide({ claims: [], agent: [], friday: [chk("tests", { flaky: true })], tries: 1 });
  assert.deepEqual(d, { phase: "verified", why: "a test failed once and passed when run again: flaky", send: false });
});
