// The checks research, recommendation 1: a linked thread's turn is checked on the tests its change touches; the whole suite once at
// Bring together. Each runner, and every way it must fall back to the whole suite.
import assert from "node:assert/strict";
import test from "node:test";
import { affectedTests } from "../src/affected-tests.js";

const pkg = (testScript: string) => JSON.stringify({ scripts: { test: testScript } });
const tree = ["src/cart.ts", "src/rates.ts", "src/util.ts", "test/cart.test.ts", "test/rates.test.ts", "README.md", "package.json"];

test("vitest and jest get the changed files as their related tests", () => {
  assert.equal(affectedTests({ command: "npm test", files: ["src/cart.ts"], tree, pkg: pkg("vitest") }), "npx vitest related --run src/cart.ts");
  assert.equal(affectedTests({ command: "npm test", files: ["src/cart.ts", "src/util.ts"], tree, pkg: pkg("jest --ci") }), "npx jest --findRelatedTests src/cart.ts src/util.ts");
});

test("node's runner gets the test files named for what changed; a file with no test of its own means the whole suite", () => {
  assert.equal(affectedTests({ command: "npm test", files: ["src/cart.ts"], tree, pkg: pkg("node --test") }), "node --test test/cart.test.ts");
  assert.equal(affectedTests({ command: "npm test", files: ["test/rates.test.ts"], tree, pkg: pkg("node --test") }), "node --test test/rates.test.ts");
  assert.equal(affectedTests({ command: "npm test", files: ["src/util.ts"], tree, pkg: pkg("node --test") }), null);
  assert.equal(affectedTests({ command: "npm test", files: ["src/cart.ts"], tree, pkg: pkg("node scripts/test.mjs") }), "node scripts/test.mjs test/cart.test.ts");
});

test("pytest by matching test files, go test by package", () => {
  const py = ["app/cart.py", "tests/test_cart.py"];
  assert.equal(affectedTests({ command: "pytest", files: ["app/cart.py"], tree: py }), "pytest tests/test_cart.py");
  assert.equal(affectedTests({ command: "python -m pytest -q", files: ["app/cart.py"], tree: py }), "python -m pytest tests/test_cart.py");
  assert.equal(affectedTests({ command: "uv run python -m pytest -q", files: ["app/cart.py"], tree: py }), "uv run python -m pytest tests/test_cart.py", "through uv, as the project runs it");
  assert.equal(affectedTests({ command: "go test ./...", files: ["pkg/cart/cart.go", "pkg/cart/tax.go"], tree: [] }), "go test ./pkg/cart");
});

test("the whole suite when it can't be told: a manifest or config, no code, an unknown runner, nothing changed", () => {
  assert.equal(affectedTests({ command: "npm test", files: ["src/cart.ts", "package.json"], tree, pkg: pkg("vitest") }), null);
  assert.equal(affectedTests({ command: "npm test", files: ["tsconfig.json"], tree, pkg: pkg("vitest") }), null);
  assert.equal(affectedTests({ command: "npm test", files: ["README.md"], tree, pkg: pkg("vitest") }), null);
  assert.equal(affectedTests({ command: "make test", files: ["src/cart.ts"], tree }), null);
  assert.equal(affectedTests({ command: "npm test", files: [], tree, pkg: pkg("vitest") }), null);
});

test("the project's own testsAffected command, with {files}", () => {
  assert.equal(affectedTests({ command: "make test", files: ["src/cart.ts", "src/a b.ts"], tree, own: "make test-some FILES='{files}'" }), "make test-some FILES='src/cart.ts 'src/a b.ts''");
});
