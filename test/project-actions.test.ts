import assert from "node:assert/strict";
import test from "node:test";
import { ACTIONS_PATH, MAX_ACTIONS, actionsFileText, detectActions, parseActions, runLine, visibleActions } from "../src/project-actions.js";

/** The shared actions file (project-actions.ts): checked in plain words, detected from scripts, never run by itself. */
const file = (actions: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ version: 1, actions, ...extra });

test("a good file loads with defaults filled in", () => {
  const r = parseActions(file([{ name: "Run tests", command: "npm test" }, { name: "Dev", command: "npm run dev", icon: "play", when: "running", scope: "repo", shortcut: "action.dev", id: "Dev Server" }]));
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.actions[0], { id: "run-tests", name: "Run tests", command: "npm test", icon: "terminal", when: "always", scope: "worktree" });
  assert.deepEqual(r.actions[1], { id: "dev-server", name: "Dev", command: "npm run dev", icon: "play", shortcut: "action.dev", when: "running", scope: "repo" });
  assert.equal(ACTIONS_PATH, ".friday/actions.json");
});

test("a file that is not JSON says so, with the line", () => {
  const r = parseActions('{\n  "actions": [\n    { "name": "A" "command": "x" }\n  ]\n}');
  assert.equal(r.actions.length, 0);
  assert.match(r.problems[0]!.message, /isn't valid JSON \(near line 3\)/);
  assert.equal(r.problems[0]!.level, "error");
});

test("an empty file, a list, and a missing actions list each get their own words", () => {
  assert.match(parseActions("  \n").problems[0]!.message, /empty/);
  assert.match(parseActions("[]").problems[0]!.message, /should be an object/);
  assert.match(parseActions("{}").problems[0]!.message, /no "actions" list/);
});

test("one bad action is skipped and named, the rest still load", () => {
  const r = parseActions(file([{ name: "Ok", command: "make" }, { command: "x" }, { name: "No command" }, { name: "Two lines", command: "a\nb" }, "nope", { name: "Ok", command: "again" }]));
  assert.deepEqual(r.actions.map((a) => a.id), ["ok"]);
  const msgs = r.problems.map((p) => `${p.where}: ${p.message}`);
  assert.ok(msgs.includes("Action 2: It has no name."));
  assert.ok(msgs.includes("Action 3 (No command): It has no command."));
  assert.ok(msgs.some((m) => m.startsWith("Action 4 (Two lines)") && /one line/.test(m)));
  assert.ok(msgs.some((m) => m.startsWith("Action 5") && /object/.test(m)));
  assert.ok(msgs.some((m) => m.startsWith("Action 6 (Ok)") && /already uses the id "ok"/.test(m)));
  assert.ok(r.problems.every((p) => p.level === "error"));
});

test("a wrong icon, when, scope or shortcut keeps the action and warns", () => {
  const r = parseActions(file([{ name: "X", command: "y", icon: "sparkle", when: "sometimes", scope: "moon", shortcut: "Bad Key", extra: 1 }]));
  assert.equal(r.actions.length, 1);
  assert.deepEqual([r.actions[0]!.icon, r.actions[0]!.when, r.actions[0]!.scope, r.actions[0]!.shortcut], ["terminal", "always", "worktree", undefined]);
  assert.equal(r.problems.length, 5);
  assert.ok(r.problems.every((p) => p.level === "warning"));
});

test("control and hidden characters in a command are refused", () => {
  assert.equal(parseActions(file([{ name: "A", command: "echo \u001b[31m" }])).actions.length, 0);
  assert.equal(parseActions(file([{ name: "A", command: "echo \u202ehi" }])).actions.length, 0);
  assert.equal(parseActions(file([{ name: "A", command: "x".repeat(2001) }])).actions.length, 0);
  assert.equal(parseActions(file([{ name: "n".repeat(41), command: "x" }])).actions.length, 0);
});

test("a long list is cut with one note", () => {
  const many = Array.from({ length: MAX_ACTIONS + 3 }, (_, i) => ({ name: `A${i}`, command: "x" }));
  const r = parseActions(file(many));
  assert.equal(r.actions.length, MAX_ACTIONS);
  assert.equal(r.problems.filter((p) => /more than/.test(p.message)).length, 1);
});

test("a BOM and another version are read, the version with a warning", () => {
  const r = parseActions(`\uFEFF${file([{ name: "A", command: "x" }], { version: 2 })}`);
  assert.equal(r.actions.length, 1);
  assert.match(r.problems[0]!.message, /version 2/);
});

test("actions that wait for a run show only while one is going", () => {
  const { actions } = parseActions(file([{ name: "Stop", command: "x", when: "running" }, { name: "Test", command: "y" }]));
  assert.deepEqual(visibleActions(actions, false).map((a) => a.name), ["Test"]);
  assert.deepEqual(visibleActions(actions, true).map((a) => a.name), ["Stop", "Test"]);
});

test("a repo action goes to the project's own folder first, per shell", () => {
  const a = { command: "npm test", scope: "repo" as const };
  assert.equal(runLine({ ...a, scope: "worktree" }, { cwd: "/w", home: "/r" }), "npm test");
  assert.equal(runLine(a, { cwd: "/r", home: "/r" }), "npm test");
  assert.equal(runLine(a, { cwd: "/w" }), "npm test");
  assert.equal(runLine(a, { cwd: "/w", home: "/r/it's" }), "cd '/r/it'\\''s' && npm test");
  assert.equal(runLine(a, { cwd: "C:\\w", home: "C:\\r" }, true), 'cd "C:\\r"; npm test');
});

test("detect: package scripts in the usual order, the package manager from the lock file, lifecycle steps left out", () => {
  const pkg = JSON.stringify({ scripts: { build: "tsc", prepare: "husky", test: "vitest", dev: "vite", "test:e2e": "pw", postinstall: "x", clean: "rm -rf dist", weird: 1 } });
  const d = detectActions({ pkg, files: ["pnpm-lock.yaml"] });
  assert.deepEqual(d.map((x) => x.action.command), ["pnpm run dev", "pnpm test", "pnpm run build", "pnpm run test:e2e", "pnpm run clean"]);
  assert.deepEqual(d.map((x) => x.action.icon), ["play", "flask", "wrench", "flask", "trash"]);
  assert.equal(d[0]!.action.name, "Dev");
  assert.equal(d[3]!.action.name, "Test e2e");
  assert.equal(detectActions({ pkg: JSON.stringify({ scripts: { test: "echo \"Error: no test specified\" && exit 1" } }) }).length, 0);
  assert.equal(detectActions({ pkg: JSON.stringify({ scripts: { dev: "x" } }), files: ["yarn.lock"] })[0]!.action.command, "yarn dev");
  assert.equal(detectActions({ pkg: JSON.stringify({ scripts: { dev: "x" } }) })[0]!.action.command, "npm run dev");
});

test("detect: Makefile and justfile targets, capped, and not found twice", () => {
  const make = "all: build\nbuild:\n\tgcc x\ntest: build\n\t./t\n.PHONY: test\nlint:\n\tl\n";
  const d = detectActions({ makefile: make, justfile: "default:\n  just --list\nserve:\n  x" });
  assert.deepEqual(d.map((x) => x.action.command), ["make build", "make test", "make lint", "just serve"]);
  assert.deepEqual(d.map((x) => x.from), ["Makefile", "Makefile", "Makefile", "justfile"]);
  const many = detectActions({ pkg: JSON.stringify({ scripts: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`s${i}`, "x"])) }) });
  assert.equal(many.length, 10);
});

test("the first file is read back as the same actions, and ends on a newline", () => {
  const d = detectActions({ pkg: JSON.stringify({ scripts: { dev: "vite", test: "vitest" } }) }).map((x) => x.action);
  const text = actionsFileText(d);
  assert.ok(text.endsWith("}\n"));
  const back = parseActions(text);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.actions, d);
});
