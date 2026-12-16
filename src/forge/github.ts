import { githubCreate, githubDetailJson, githubFailures, githubFeedback, githubSlug, githubStatusJson } from "../runner/git.js";
import { githubAct, githubDetail, githubFiles } from "../runner/pr-actions.js";
import { githubCheckLog, githubPanel } from "../runner/pr-panel.js";
import { githubStatus } from "../runner/github.js";
import { wordsOf } from "./detect.js";
import { newChangeUrl } from "./remote.js";
import type { Forge } from "./types.js";

/**
 * GitHub, as the runner has always done it: `gh` where it is installed, GitHub's REST and GraphQL as the person (runner/github.ts is
 * the login). This file only gives what was already there its place behind the Forge interface; nothing behaves differently.
 */
export const githubForge: Forge = {
  kind: "github",
  words: wordsOf("github"),
  async account() {
    const s = await githubStatus();
    return { connected: s.connected, host: "github.com", ...(s.login ? { login: s.login } : {}), ...(s.avatar ? { avatar: s.avatar } : {}), ...(s.source ? { source: s.source === "gh" ? ("cli" as const) : s.source === "env" ? ("env" as const) : ("friday" as const) } : {}), ...(s.error ? { error: s.error } : {}) };
  },
  create: (i) => githubCreate(i),
  newChangeUrl(remote, base, branch) {
    const slug = githubSlug(remote);
    return slug ? newChangeUrl({ kind: "github", host: "github.com", project: slug }, base, branch) : null;
  },
  statusJson: (ctx, url) => githubStatusJson(ctx.cwd, url),
  detailJson: (ctx, url) => githubDetailJson(ctx.cwd, url),
  failures: (ctx, url) => githubFailures(ctx.cwd, url),
  feedback: (ctx, url) => githubFeedback(ctx.cwd, url),
  panel: (p) => githubPanel(p),
  checkLog: (p) => githubCheckLog(p),
  files: (p) => githubFiles(p),
  detail: (p) => githubDetail(p),
  act: (p) => githubAct(p),
};
