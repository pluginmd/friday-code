// One change across several repos, committed and shipped as one (2026-12-17 multi-repo pass): the other repos first, the thread's own
// last; a repo on main moved onto a branch before its pull request; each pull request tied to the others.
import assert from "node:assert/strict";
import { test } from "node:test";
import { acrossRepos, repoLabel, reposChanged } from "../src/client/across-repos.js";

const file = (path: string, repo?: string) => ({ path, status: "M", added: 1, removed: 0, ...(repo ? { repo } : {}) }) as any;

test("a Friday copy of a repo is named for the repo", () => {
  assert.equal(repoLabel("/Users/a/.friday/worktrees/api-1a2b3c4d"), "api");
  assert.equal(repoLabel("/Users/a/code/api-1a2b3c4d"), "api-1a2b3c4d", "a folder of the person's own keeps its name");
  assert.equal(repoLabel("/Users/a/code/web/"), "web");
});

test("the repos changed, the lane's own first, without what was committed since", () => {
  const files = [file("discounts.js", "/w/api"), file("README.md"), file("src/a.ts", "/w/api")];
  const r = reposChanged(files, "/code/web");
  assert.deepEqual(r.map((x) => [x.name, x.files.length]), [["web", 1], ["api", 2]]);
  const after = reposChanged(files, "/code/web", [{ repo: "/w/api", paths: ["discounts.js", "src/a.ts"] }]);
  assert.deepEqual(after.map((x) => x.name), ["web"]);
});

test("Ship across repos: commits each, the others' pull requests first, the thread's own linking them", async () => {
  const sent: Record<string, any>[] = [];
  const prs: Record<string, string> = {};
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    const u = String(url);
    if (u.includes("/repo?op=status")) {
      const api = u.includes("dir=");
      return new Response(JSON.stringify({ output: JSON.stringify({ branch: api ? "main" : "friday/discounts", staged: [], unstaged: [{ path: api ? "discounts.js" : "README.md" }], untracked: [] }) }));
    }
    if (u.includes("/pr-draft")) return new Response(JSON.stringify({ title: "Discount codes", body: "What changed." }));
    return new Response("{}");
  }) as typeof fetch;
  try {
    const r = await acrossRepos({
      sid: "s1",
      invite: "i",
      lane: "main",
      repos: reposChanged([file("README.md"), file("discounts.js", "/w/api")], "/code/web"),
      message: "Discount codes\n\nA field and its check.",
      pr: true,
      prOf: (repo) => prs[repo] ?? "",
      send: async (cmd) => {
        sent.push(cmd);
        if (cmd.type === "folder.pr") prs[(cmd.dir as string) ?? ""] = cmd.dir ? "https://github.com/o/api/pull/7" : "https://github.com/o/web/pull/12";
        return { ok: true };
      },
    });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.committed, ["api", "web"]);
    const kinds = sent.map((c) => `${c.type}${c.dir ? "@api" : "@web"}`);
    assert.deepEqual(kinds, ["folder.switch@api", "folder.commit@api", "folder.commit@web", "folder.pr@api", "folder.pr@web"], "api moved off main first; pull requests last, the thread's own at the end");
    const webPr = sent.find((c) => c.type === "folder.pr" && !c.dir)!;
    assert.match(webPr.body, /Goes with:\n- api: https:\/\/github\.com\/o\/api\/pull\/7/);
    const apiPr = sent.find((c) => c.type === "folder.pr" && c.dir)!;
    assert.match(apiPr.body, /Part of one change across api, web/);
    assert.deepEqual(r.prs.map((p) => p.name), ["api", "web"]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a stop in one repo says which", async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ output: JSON.stringify({ branch: "x", staged: [], unstaged: [{ path: "a.js" }], untracked: [] }) }))) as typeof fetch;
  const r = await acrossRepos({ sid: "s", invite: "i", lane: "main", repos: reposChanged([file("a.js", "/w/api")], "/code/web"), message: "m", pr: false, prOf: () => "", send: async () => ({ ok: false, error: "nothing to commit" }) });
  assert.equal(r.ok, false);
  assert.equal(r.error, "api: nothing to commit");
});
