// A pull request opened in the chat gets a card (Arun, 2026-12-15): what the card says of it, read from the call that opened it.
import assert from "node:assert/strict";
import test from "node:test";
import { openedPrFacts } from "../src/client/pr-pick.js";

const URL = "https://github.com/acme/app/pull/42";

test("a gh pr create command's title, base, head and draft flags", () => {
  const f = openedPrFacts(URL, { command: `gh pr create --title "Fix the \\"login\\" loop" --base main --head fix/login --draft --body 'x'` });
  assert.deepEqual(f, { url: URL, title: 'Fix the "login" loop', base: "main", branch: "fix/login", draft: true });
});

test("short flags and = forms", () => {
  const f = openedPrFacts(URL, { command: "gh pr create -t 'Add search' -B=develop -H feat/search -b 'body'" });
  assert.equal(f.title, "Add search");
  assert.equal(f.base, "develop");
  assert.equal(f.branch, "feat/search");
  assert.equal(f.draft, false);
});

test("a GitHub tool's own fields win, and nothing made up when none are given", () => {
  assert.deepEqual(openedPrFacts(URL, { title: "Ship it", base: "main", head: "ship", draft: true }), { url: URL, title: "Ship it", base: "main", branch: "ship", draft: true });
  assert.deepEqual(openedPrFacts(URL, { command: "gh pr create --fill" }), { url: URL, title: "", draft: false });
});

test("a body that mentions --title isn't read as the flag", () => {
  const f = openedPrFacts(URL, { command: `gh pr create --body "use--title later" --title Real` });
  assert.equal(f.title, "Real");
});
