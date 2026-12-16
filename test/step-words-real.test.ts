// Steps from real session logs (~/.friday/logs, 2026-12-16 hunt: "everything needs to be dynamic and accurate... not just random
// stuff"), replayed through the working-line words. Each case is a call that was said wrong: cut mid-word, said as the wrapper
// around it, said as "Working", or said by its folder rather than what it searched for.
import assert from "node:assert/strict";
import test from "node:test";
import { callDoing, commandGist, doingWords, runWords } from "../src/step-words.js";
import { describeCall } from "../src/activity-line.js";

const shell = (command: string, description?: string) => ({ name: "shell", arguments: JSON.stringify({ command, ...(description ? { description } : {}) }) });
const said = (call: { name: string; arguments: string }) => doingWords(callDoing(call));
/** Never ends in half an escape, nor shows the shell wrapper it ran in. */
const whole = (s: string) => !/\\…?$/.test(s) && !/zsh|bash -/.test(s);

test("a long path in a command is said by its last parts, not cut mid-word", () => {
  const cat = shell("cat /Users/dev-user/.claude/plugins/cache/marketingskills/marketing-skills/2.13.0/skills/social/SKILL.md");
  assert.equal(said(cat), "Running cat social/SKILL.md");
  assert.equal(describeCall(cat), "Running cat social/SKILL.md");
  assert.equal(said(shell('grep -rn "getAutoResponseStatus" /Users/dev-user/Desktop/shop/shop/server/index.js | head -10')), 'Running grep -rn "getAutoResponseStatus" server/index.js');
  assert.equal(said(shell("git -C /Users/dev-user/Desktop/shop/shop log --oneline -1 2>&1 | head -1")), "Running git log --oneline -1");
  // A deep path to a file from here, and the program by its name; an API's address is no file and stays.
  assert.equal(said(shell("sed -n 236,330p .venv/lib/python3.12/site-packages/mlx_lm/tuner/trainer.py")), "Running sed -n 236,330p tuner/trainer.py");
  assert.equal(said(shell("~/.cargo/bin/cargo test --manifest-path src-tauri/Cargo.toml")), "Running cargo test --manifest-path src-tauri/Cargo.toml");
  assert.equal(commandGist("gh api repos/acme/shop/releases/tags/v0.4.4"), "gh api repos/acme/shop/releases/tags/v0.4.4");
  // One long file name: cut where its parts meet, never in the middle of one.
  assert.equal(said(shell("cat /Users/dev-user/Friday/teammates/Sage/gtm/2026-11-15-daily-reddit-drafts-first-half.md")), "Running cat gtm/2026-11-15-daily-reddit-drafts-first…");
  assert.equal(said({ name: "claim_task", arguments: "{}" }), "Taking a task from the board");
  // Windows: a drive path and backslashes.
  assert.equal(commandGist("type C:\\Users\\ada\\projects\\shop\\src\\cart.ts"), "type src\\cart.ts");
  assert.equal(commandGist("cd /d C:\\Users\\ada\\shop && npm test"), "npm test");
  // Too long even so: cut after a whole file name.
  assert.equal(said(shell('grep -rn "isThreat" /Users/dev-user/Desktop/shop/shop/server/ml-classifier.js /Users/dev-user/Desktop/shop/shop/server/go-ingest.js /Users/dev-user/Desktop/shop/shop/server/zeek.js | head -25')), 'Running grep -rn "isThreat" server/ml-classifier.js…');
  assert.equal(said(shell("ls -la /Users/dev-user/Friday/friday-work-site/marketing/oss-launch")), "Running ls -la marketing/oss-launch");
  assert.ok(whole(said(shell('/bin/zsh -lc "gh api --paginate repos/acme/shop/releases --jq \'.[] | .tag_name\'"'))));
});

test("Codex's shell wrapper is taken off, and a chain is split outside its quotes", () => {
  assert.equal(commandGist(`/bin/zsh -lc "gh api repos/acme/shop --jq '.stargazers_count'"`), "gh api repos/acme/shop --jq '.stargazers_count'");
  assert.equal(commandGist(`bash -lc 'npm test'`), "npm test");
  const node = shell(`/bin/zsh -lc "node -e 'const fs=require(\\"fs\\"); const yaml=require(\\"js-yaml\\"); const c=yaml.load(fs.readFileSync(\\"docker-compose.yml\\",\\"utf8\\")); console.log(c)'"`);
  assert.equal(said(node), "Running a node script");
  assert.equal(said(shell(`grep -n "^export\\|^function" src/cart/totals.ts src/cart/tax.ts src/cart/discounts.ts src/cart/rounding.ts | head`)), 'Running grep -n "^export\\|^function"…');
});

test("a loop whose do is on its own line is never said as a cut-off loop", () => {
  const loop = "for n in Awesome-AITools Awesome-AI-Agents awesome-llm-apps awesome-ai-tools\ndo\n  gh api repos/x/$n --jq .stargazers_count\ndone";
  assert.equal(said(shell(loop)), "Running gh api repos/x/$n --jq .stargazers_count");
  assert.equal(runWords("while true\ndo\n  sleep 5\ndone"), "Running sleep 5");
  assert.ok(!/for n in/.test(said(shell("for n in a b c d e f g h i j k l m n o p q r s t u v w x y z aa bb cc dd ee ff\ndo\n  echo $n\ndone"))));
});

test("a command led by its own cd line, or by settings, is said by what it runs", () => {
  const nova = "cd ~/Friday/teammates/Nova/oss/t/awesome-opensource-ai\ngit config user.name >/dev/null || git config user.name \"Ada Dev\"\ngit rebase upstream/main 2>&1 | tail -4";
  assert.equal(said(shell(nova)), "Running git config user.name");
  // Over 120 characters before its `;`: the cd was cut and kept (the step's target was its first line, cut to 120).
  const long = 'cd /Users/dev-user/.claude/projects/-Users-dev-user-Friday-teammates-Quinn/92475cdd-57cd-448a-9ef8-b588b3994202/tool-results/; f=mcp-friday-read_artifact-1796769394670-itsi36.txt; grep -n "^#\\|QUINN" $f | head -60';
  assert.doesNotMatch(said(shell(long)), /^Running cd /);
  assert.equal(commandGist('F=/Users/a/.claude/projects/x/tool-results/out.txt; grep -c "fail" $F'), 'grep -c "fail" $F');
  assert.equal(commandGist("set -euo pipefail\nnpm ci\nnpm test"), "npm ci");
});

test("a search is said by what it looks for, not the folder it looks in", () => {
  const grep = { name: "search", arguments: JSON.stringify({ pattern: "severity-colors", path: "/Users/dev-user/Desktop/shop/shop/client/src" }) };
  assert.equal(said(grep), "Searching for “severity-colors”");
  assert.equal(describeCall(grep), "Searching the code for “severity-colors”");
});

test("Claude Code's own tools are said as what they do, never Working or their raw name", () => {
  const call = (name: string, args: Record<string, unknown> = {}) => ({ name, arguments: JSON.stringify(args) });
  const cases: [string, Record<string, unknown>, string][] = [
    ["AskUserQuestion", { questions: [{ question: "Which should I delete?" }] }, "Asking you"],
    ["ToolSearch", { query: "select:mcp__supabase__list_projects" }, "Loading its tools"],
    ["Monitor", { description: "Qwen download progress and data build finish", command: "while true; do du -sm $D; sleep 60; done" }, "Watching Qwen download progress and data build finish"],
    ["Monitor", { command: "tail -f server.log" }, "Watching tail -f server.log"],
    ["TaskStop", { task_id: "a23dd5a2a1216795c" }, "Stopping a background command"],
    ["Skill", { skill: "code-review" }, "Using the code-review skill"],
    ["ScheduleWakeup", { delaySeconds: 300 }, "Scheduling its next check"],
    ["SendMessage", { to: "a189011eb73eb5b66", message: "Finish now" }, "Messaging a subagent"],
    ["friday_browser", { action: "open", url: "http://localhost:5199/" }, "Browsing localhost"],
  ];
  for (const [name, args, words] of cases) {
    assert.equal(said(call(name, args)), words, name);
    assert.equal(describeCall(call(name, args)), words, `${name}, in the history`);
  }
});

test("an artifact is said by its name, not its id cut mid-word", () => {
  const edit = { name: "mcp__friday__edit_artifact", arguments: JSON.stringify({ artifact: "friday-directory-submission-trac-1b043ae4", edits: [] }) };
  assert.equal(said(edit), "Changing friday directory submission");
  assert.equal(said({ name: "mcp__friday__read_artifact", arguments: JSON.stringify({ artifact: "launch-plan-0a1b2c3d" }) }), "Reading launch plan");
  // A title is said as it is.
  assert.equal(said({ name: "mcp__friday__make_artifact", arguments: JSON.stringify({ title: "Launch plan", kind: "doc" }) }), "Making Launch plan");
});

test("a Windows path in the history is said by its last parts", () => {
  assert.equal(describeCall({ name: "read", arguments: JSON.stringify({ path: "C:\\Users\\ada\\shop\\src\\cart.ts" }) }), "Reading src/cart.ts");
});
