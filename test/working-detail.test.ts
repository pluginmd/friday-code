// A coding session's working line says exactly what is happening (Arun, 2026-12-15: "give the working states more info … show what is
// being ran or done"): the command worth reading, the file, the search, and what it is thinking about while it thinks aloud.
import assert from "node:assert/strict";
import test from "node:test";
import { callDoing, commandGist, doingWords, goingOver, runWords, scripty, thoughtLine, wordCut } from "../src/step-words.js";
import { cardTime, exactStep } from "../src/client/run-line.js";

// Arun, 2026-12-16: a run line "jumped and said 1ms". A step logged as its result came in (real logs: `sleep 60; du -sh …` at 1ms)
// has no true time under a second, and the tool group added its cards' times up between steps.
test("a call's card says no time under a second", () => {
  assert.equal(cardTime(1), undefined);
  assert.equal(cardTime(999), undefined);
  assert.equal(cardTime(undefined), undefined);
  assert.equal(cardTime(1000), 1000);
  assert.equal(cardTime(64_200), 64_200);
});

test("a command is said as the part worth reading", () => {
  assert.equal(commandGist("cd /Users/a/app && CI=1 npm test 2>&1 | tail -n 40"), "npm test");
  assert.equal(commandGist("cd app; FOO=\"a b\" BAR=1 node --test test/x.test.ts | head -20"), "node --test test/x.test.ts");
  assert.equal(commandGist("git status && git diff --stat"), "git status && git diff --stat");
  assert.equal(commandGist("cat a.log | grep fail"), "cat a.log | grep fail");
  assert.equal(commandGist("npm run build\nnpm test"), "npm run build");
  // Nothing left after the trimming: the command as it was.
  assert.equal(commandGist("cd app"), "cd app");
  assert.equal(doingWords({ name: "shell", target: "cd /x && npm test 2>&1 | tail -5" }), "Running npm test");
});

// Arun, 2026-12-16, of "Running for f in src/client/handsfree.ts src/client/HandsFreeStrip…": "this is being cutoff... it doesnt look good".
test("a script is said in words, never cut off mid-loop", () => {
  const loop = 'cd /x && for f in src/client/handsfree.ts src/client/HandsFreeStrip.tsx src/crew-control.ts; do echo "$f: $(git log -1 -- $f)"; done';
  // The tool's own words for it, when it gave some.
  assert.equal(runWords(loop, "Find when hands-free files were added and their sizes."), "Find when hands-free files were added and their sizes");
  assert.equal(doingWords(callDoing({ name: "shell", arguments: JSON.stringify({ command: loop, description: "Map imports of the hands-free modules" }) })), "Map imports of the hands-free modules");
  // Without them: the loop's own command when it reads well, else what kind of script it is; never "for f in …".
  assert.equal(runWords("for f in a b; do npm test -- $f; done"), "Running npm test -- $f");
  assert.equal(runWords(loop), "Running a script");
  assert.equal(runWords('git log --oneline --format="%h %ad %s" --date=short -i --grep="hands-free" | head -20 && git tag --sort=-creatordate'), "Running a git script");
  // A short plain command keeps its exact words, the description or not.
  assert.equal(runWords("npm test", "Run the tests"), "Running npm test");
  // Several lines are a script, even when the first line is short.
  assert.equal(runWords("npm run build\nnpm test", "Build, then test"), "Build, then test");
  assert.equal(doingWords(callDoing({ name: "shell", arguments: JSON.stringify({ command: "npm run build\nnpm test" }) })), "Running npm run build");
  assert.equal(scripty("npm test"), false);
  assert.equal(scripty("python3 - <<'EOF'"), true);
  // A long description ends on a whole word.
  const said = runWords(loop, "Read every hands-free module's first commit, its date, its subject and how many lines it has now");
  assert.ok(said.length <= 56 && said.endsWith("…") && !/\w…$/.test(said.replace(/\s\S*…$/, "")), said);
  assert.equal(wordCut("Read every hands-free module's first commit and its date", 30), "Read every hands-free…");
});

test("its thinking is said a finished sentence at a time, or by its last heading", () => {
  assert.equal(thoughtLine("The README only names the checkout. I should look at format.js to see how rounding works. Then I'll ch"), "I should look at format.js to see how rounding works");
  // The sentence still coming isn't said yet, nor one too short to say anything.
  assert.equal(thoughtLine("I should look at format.js to see how rounding works"), "");
  assert.equal(thoughtLine("Hmm. Ok. "), "");
  // Codex heads its summaries in bold.
  assert.equal(thoughtLine("**Inspecting checkout totals**\n\nI'm reading the cart.\n\n**Planning the rounding fix**\n\nThe"), "Planning the rounding fix");
  assert.ok(thoughtLine(`${"A long thought that goes on and on about the cart and its totals. ".repeat(3)}`).length <= 90);
});

test("a coding session's step under way is said exactly, and gone over by the same words", () => {
  const step = (mark: string, verb: string, target: string) => ({ id: "1", mark, verb, target, state: "running" as const });
  assert.equal(exactStep(step("›_", "Ran", "cd app && npm test 2>&1 | tail -40")), "Running npm test");
  assert.equal(exactStep(step("›_", "Ran", "npm run build")), "Running npm run build");
  assert.equal(exactStep(step("≡", "Read", "src/cart/totals.ts")), "Reading totals.ts");
  assert.equal(exactStep(step("±", "Edited", "src/cart/totals.ts")), "Editing totals.ts");
  assert.equal(exactStep(step("+", "Wrote", "docs/notes.md")), "Writing notes.md");
  assert.equal(exactStep(step("⌕", "Searched", "roundHalf")), "Searching for “roundHalf”");
  assert.equal(goingOver(exactStep(step("⌕", "Searched", "roundHalf"))), "Going over the results for “roundHalf”");
  assert.equal(goingOver(exactStep(step("›_", "Ran", "npm test"))), "Going over what npm test printed");
});
