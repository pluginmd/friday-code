import assert from "node:assert/strict";
import test from "node:test";
import { filesOf, overlaps, queueSplit } from "../src/managers.js";
import { cleanSplit } from "../src/thread-split.js";

test("a task's files are the paths and file names its words give, not links, dates or and/or", () => {
  assert.deepEqual(filesOf("Fix the total in src/cart.ts and `client/Cart.tsx`, see https://x.dev/a/b.js"), ["src/cart.ts", "client/Cart.tsx"]);
  assert.deepEqual(filesOf("Tidy the styles in src/client/ and package.json."), ["src/client", "package.json"]);
  assert.deepEqual(filesOf("Ship it by 12/16 and/or before Friday"), []);
  assert.deepEqual(filesOf("Make the login page faster"), []);
  // Words that only look like paths: a framework's name, A/B and CI/CD, read/write, a top folder alone. ../ and ./ are dropped.
  assert.deepEqual(filesOf("Upgrade Next.js and Node.js, A/B test the CI/CD and read/write paths, client/server split, v2/v3"), []);
  assert.deepEqual(filesOf("Update src/ tests and ../shared/util.ts"), ["shared/util.ts"]);
});

test("two tasks overlap on the same file, a file inside the other's folder, or the same file name with no folder", () => {
  assert.equal(overlaps(["src/cart.ts"], ["src/cart.ts"]), "src/cart.ts");
  assert.equal(overlaps(["src/client"], ["src/client/Cart.tsx"]), "src/client/Cart.tsx");
  assert.equal(overlaps(["src/client/Cart.tsx"], ["src/client"]), "src/client/Cart.tsx");
  assert.equal(overlaps(["cart.ts"], ["src/cart.ts"]), "src/cart.ts");
  assert.equal(overlaps(["src/cart.ts"], ["lib/cart.ts"]), null, "same name in two folders is two files");
  assert.equal(overlaps(["src/cart.ts"], ["src/tax.ts"]), null);
  assert.equal(overlaps([], ["src/tax.ts"]), null);
});

test("queued tasks as a split: titles kept apart, files owned, a task waits for every earlier one it shares a file with", () => {
  const { threads, waits } = queueSplit([{ text: "Fix src/a.ts" }, { text: "Fix src/a.ts again" }, { text: "Docs: README.md and src/a.ts" }, { text: "Fix the logo" }]);
  assert.deepEqual(threads.map((t) => t.title), ["Fix src/a.ts", "Fix src/a.ts again", "Docs", "Fix the logo"]);
  assert.deepEqual(threads.map((t) => t.after ?? []), [[], ["Fix src/a.ts"], ["Fix src/a.ts", "Fix src/a.ts again"], []]);
  assert.equal(threads[3]!.owns, undefined);
  assert.equal(waits.length, 3);
  // Same words twice: two threads, two names.
  assert.deepEqual(queueSplit([{ text: "Fix it" }, { text: "Fix it" }]).threads.map((t) => t.title), ["Fix it", "Fix it 2"]);
  // And the split card takes them as they are.
  const clean = cleanSplit(threads)!;
  assert.deepEqual(clean.map((t) => t.after ?? []), threads.map((t) => t.after ?? []));
});
