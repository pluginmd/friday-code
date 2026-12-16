import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { addWorktree, worktreeChange } from "../src/runner/git.js";

/**
 * A git command Friday gives a time limit ends by it, even when a hook it ran (post-checkout, an LFS download) left a process
 * holding its output: every copy of a repository is made in one line, and one add that never settled held up every add,
 * remove and prune of that repository after it for good.
 */

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 5 });
});

async function repoWithHook(hook: string): Promise<string> {
  const r = await mkdtemp(path.join(tmpdir(), "friday-stability-git-"));
  dirs.push(r);
  await writeFile(path.join(r, "a.txt"), "hello\n");
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: r, stdio: "ignore" });
  g("init", "-q");
  g("add", "-A");
  g("commit", "-qm", "init");
  await writeFile(path.join(r, ".git", "hooks", "post-checkout"), `#!/bin/sh\n${hook}\n`);
  await chmod(path.join(r, ".git", "hooks", "post-checkout"), 0o755);
  return r;
}

test("a copy whose checkout hook never finishes is given up on, and the repository's next copy isn't held behind it", { skip: process.platform === "win32" }, async (t) => {
  const was = { trees: process.env.FRIDAY_WORKTREES, ms: process.env.FRIDAY_WORKTREE_ADD_MS };
  const trees = await mkdtemp(path.join(tmpdir(), "friday-stability-trees-"));
  dirs.push(trees);
  process.env.FRIDAY_WORKTREES = trees;
  process.env.FRIDAY_WORKTREE_ADD_MS = "800";
  t.after(() => {
    for (const [k, v] of [["FRIDAY_WORKTREES", was.trees], ["FRIDAY_WORKTREE_ADD_MS", was.ms]] as const) v === undefined ? delete process.env[k] : (process.env[k] = v);
  });
  // A post-checkout hook stuck on something that never comes back (an LFS download, a script waiting on the network).
  const root = await repoWithHook(`echo $$ > "${"$"}(git rev-parse --git-common-dir)/hook.pid"; exec sleep 30`);
  t.after(async () => {
    const pid = Number(await readFile(path.join(root, ".git", "hook.pid"), "utf8").catch(() => ""));
    if (pid > 0) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Gone already.
      }
    }
  });
  let limit: ReturnType<typeof setTimeout> | undefined;
  const first = await Promise.race([
    addWorktree(root, "stuck").then(() => "added", (e: Error) => `failed: ${e.message}`),
    new Promise<string>((r) => (limit = setTimeout(() => r("still waiting"), 10_000))),
  ]);
  clearTimeout(limit);
  assert.match(first, /^failed/, "ended at its time limit, not waited on for good");
  const next = await Promise.race([worktreeChange(root, ["prune"], 5000).then(() => "pruned"), new Promise<string>((r) => (limit = setTimeout(() => r("held"), 8000)))]);
  clearTimeout(limit);
  assert.equal(next, "pruned", "the repository's line moved on");
});

test("the port finder's look at a dev server that streams its page closes its connection, instead of one more on every scan", async (t) => {
  const http = await import("node:http");
  const { answersHttp } = await import("../src/runner/ports.js");
  // A server whose "/" never ends (server-sent events): the probe's idle limit never fires while data keeps coming.
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    const tick = setInterval(() => res.write("data: tick\n\n"), 50);
    res.on("close", () => clearInterval(tick));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const port = (server.address() as { port: number }).port;
  for (let i = 0; i < 3; i++) assert.equal(await answersHttp("127.0.0.1", port), true);
  await new Promise((r) => setTimeout(r, 400));
  const open = await new Promise<number>((r) => server.getConnections((_e, n) => r(n)));
  assert.equal(open, 0, "every look let go of its connection");
});

test("unpacking moved work fetches origin without ever asking for a password", { skip: process.platform === "win32" }, async (t) => {
  const { unpackWork } = await import("../src/runner/move.js");
  const root = await repoWithHook("true");
  execFileSync("git", ["remote", "add", "origin", "https://example.invalid/shop.git"], { cwd: root });
  // A git that records how it was asked to fetch origin, and is the real git for everything else.
  const bin = await mkdtemp(path.join(tmpdir(), "friday-stability-bin-"));
  dirs.push(bin);
  const seen = path.join(bin, "fetch-env");
  await writeFile(path.join(bin, "git"), `#!/bin/sh\ncase " $* " in *" fetch -q origin "*) echo "prompt=$GIT_TERMINAL_PROMPT gcm=$GCM_INTERACTIVE" > "${seen}"; exit 1;; esac\nexec /usr/bin/git "$@"\n`);
  await chmod(path.join(bin, "git"), 0o755);
  const was = { path: process.env.PATH, prompt: process.env.GIT_TERMINAL_PROMPT, gcm: process.env.GCM_INTERACTIVE };
  process.env.PATH = `${bin}:${was.path}`;
  delete process.env.GIT_TERMINAL_PROMPT;
  delete process.env.GCM_INTERACTIVE;
  t.after(() => {
    process.env.PATH = was.path;
    for (const [k, v] of [["GIT_TERMINAL_PROMPT", was.prompt], ["GCM_INTERACTIVE", was.gcm]] as const) v === undefined ? delete process.env[k] : (process.env[k] = v);
  });
  await unpackWork(root, { bundle: "", ref: "refs/x", head: "0", snapshot: "0", branch: "b", remote: "" }, "b").catch(() => {});
  assert.equal((await readFile(seen, "utf8")).trim(), "prompt=0 gcm=never", "a sign-in prompt would hold the move for its whole time limit");
});
