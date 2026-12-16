import { parsePrUrl } from "../pr-feedback.js";
import { trimLog, type PrExtra, type PrThread } from "../pr-panel-state.js";
import { forgeForUrl } from "../forge/index.js";
import { githubGraphql, githubRest, machineToken } from "./github.js";

/**
 * What the Pull request panel does and reads beyond Code Review's own buttons (pr-actions.ts; Arun, 2026-12-13: "Yes build it"):
 * review threads, the checks the branch requires, auto-merge, the merge queue, close and reopen, draft, delete the branch, revert,
 * a failing check's log. All as the person, through this computer's GitHub login, and none unless somebody pressed the button for
 * it. A thread's id, a login and a link are checked here, not trusted from the page; a branch to delete is GitHub's word for it.
 */

function ref(url: string) {
  const r = parsePrUrl(url);
  if (!r) throw new Error("That isn't a GitHub pull request link.");
  return { ...r, route: `/repos/${r.owner}/${r.repo}/pulls/${r.number}`, repoRoute: `/repos/${r.owner}/${r.repo}` };
}

const ID = /^[\w=+/-]{4,120}$/;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;

const QUERY = `query($owner:String!,$name:String!,$number:Int!,$base:String!){
  viewer{login}
  repository(owner:$owner,name:$name){
    squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed autoMergeAllowed deleteBranchOnMerge
    mergeQueue(branch:$base){id}
    pullRequest(number:$number){
      id state isDraft isCrossRepository headRefOid mergeable mergeStateStatus isInMergeQueue
      autoMergeRequest{mergeMethod enabledBy{login}}
      headRef{id}
      mergeCommit{oid}
      reviewThreads(first:60){totalCount nodes{id isResolved isOutdated path line originalLine viewerCanResolve comments(first:30){nodes{author{login} body createdAt}}}}
      commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{__typename ... on CheckRun{name isRequired(pullRequestNumber:$number)} ... on StatusContext{context isRequired(pullRequestNumber:$number)}}}}}}}
    }
  }
}`;

interface Raw {
  viewer?: { login?: string };
  repository?: {
    squashMergeAllowed?: boolean;
    mergeCommitAllowed?: boolean;
    rebaseMergeAllowed?: boolean;
    autoMergeAllowed?: boolean;
    deleteBranchOnMerge?: boolean;
    mergeQueue?: { id?: string } | null;
    pullRequest?: {
      id?: string;
      state?: string;
      isDraft?: boolean;
      isCrossRepository?: boolean;
      headRefOid?: string;
      mergeable?: string;
      mergeStateStatus?: string;
      isInMergeQueue?: boolean;
      autoMergeRequest?: { mergeMethod?: string; enabledBy?: { login?: string } | null } | null;
      headRef?: { id?: string } | null;
      mergeCommit?: { oid?: string } | null;
      reviewThreads?: { totalCount?: number; nodes?: { id?: string; isResolved?: boolean; isOutdated?: boolean; path?: string; line?: number | null; originalLine?: number | null; viewerCanResolve?: boolean; comments?: { nodes?: { author?: { login?: string } | null; body?: string; createdAt?: string }[] } }[] };
      commits?: { nodes?: { commit?: { statusCheckRollup?: { contexts?: { nodes?: { name?: string; context?: string; isRequired?: boolean }[] } } | null } }[] };
    } | null;
  } | null;
}

/** Shapes GitHub's answer into the panel's: nothing from it is trusted to be there. Exported for its test. */
export function extraOf(raw: Raw): PrExtra {
  const repo = raw.repository;
  const pr = repo?.pullRequest;
  if (!pr) throw new Error("GitHub doesn't know that pull request.");
  const state = String(pr.state ?? "").toUpperCase();
  const merge = String(pr.mergeable ?? "").toUpperCase();
  const nodes = pr.reviewThreads?.nodes ?? [];
  const required = new Set<string>();
  for (const c of pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? []) if (c?.isRequired) required.add(String(c.name ?? c.context ?? ""));
  required.delete("");
  const time = (v?: string) => (v && Number.isFinite(Date.parse(v)) ? Date.parse(v) : 0);
  const threads: PrThread[] = nodes
    .filter((t) => t && typeof t.id === "string")
    .map((t) => ({
      id: String(t.id),
      resolved: !!t.isResolved,
      outdated: !!t.isOutdated,
      path: String(t.path ?? "").slice(0, 400),
      line: typeof t.line === "number" ? t.line : typeof t.originalLine === "number" ? t.originalLine : null,
      canResolve: t.viewerCanResolve !== false,
      comments: (t.comments?.nodes ?? []).map((c) => ({ author: String(c?.author?.login ?? "someone").slice(0, 60), body: String(c?.body ?? "").slice(0, 4000), at: time(c?.createdAt) })),
    }))
    .filter((t) => t.comments.length);
  return {
    head: String(pr.headRefOid ?? ""),
    state: state === "MERGED" ? "merged" : state === "CLOSED" ? "closed" : "open",
    draft: !!pr.isDraft,
    mergeable: merge === "MERGEABLE" ? "mergeable" : merge === "CONFLICTING" ? "conflicting" : "unknown",
    mergeState: String(pr.mergeStateStatus ?? "UNKNOWN").toUpperCase(),
    autoMerge: pr.autoMergeRequest ? { method: String(pr.autoMergeRequest.mergeMethod ?? "SQUASH").toLowerCase(), by: String(pr.autoMergeRequest.enabledBy?.login ?? "") } : null,
    autoMergeAllowed: !!repo?.autoMergeAllowed,
    queue: !!repo?.mergeQueue?.id,
    inQueue: !!pr.isInMergeQueue,
    methods: { squash: repo?.squashMergeAllowed !== false, merge: repo?.mergeCommitAllowed !== false, rebase: repo?.rebaseMergeAllowed !== false },
    required: [...required].sort(),
    threads,
    threadsMore: (pr.reviewThreads?.totalCount ?? 0) > nodes.length,
    viewer: String(raw.viewer?.login ?? ""),
    branchGone: !pr.headRef,
    fork: !!pr.isCrossRepository,
    ...(pr.mergeCommit?.oid ? { mergeCommit: pr.mergeCommit.oid } : {}),
    deleteOnMerge: !!repo?.deleteBranchOnMerge,
  };
}

/** The pull request beyond what its route says: the commit it is at, review threads, required checks, auto-merge, the queue. On whichever host it is (forge/). */
export async function prPanel(p: { url: string; base?: string }): Promise<PrExtra> {
  return (await forgeForUrl(p.url)).panel(p);
}

/** GitHub's: the GitHub driver's `panel` (forge/github.ts). */
export async function githubPanel(p: { url: string; base?: string }): Promise<PrExtra> {
  const r = ref(p.url);
  const base = /^[\w./-]{1,200}$/.test(p.base ?? "") ? p.base! : (await githubRest<{ base?: { ref?: string } }>("GET", r.route)).base?.ref || "main";
  return extraOf(await githubGraphql<Raw>(QUERY, { owner: r.owner, name: r.repo, number: r.number, base }));
}

// ── a check's log ────────────────────────────────────────────────────

const apiBase = () => process.env.FRIDAY_GITHUB_API || "https://api.github.com";
const JOB = /\/actions\/runs\/(\d+)\/job\/(\d+)/;

/** A failing check's log on whichever host the pull request is (forge/). */
export async function prCheckLog(p: { url: string; link: string; lines?: number }): Promise<{ lines: string[]; total: number; more: boolean } | { none: string }> {
  return (await forgeForUrl(p.url)).checkLog(p);
}

/** A failing check's log, cut to its end (pr-panel-state.ts trimLog). Only GitHub Actions jobs have one to read here. */
export async function githubCheckLog(p: { url: string; link: string; lines?: number }): Promise<{ lines: string[]; total: number; more: boolean } | { none: string }> {
  const r = ref(p.url);
  const m = JOB.exec(p.link);
  if (!m || !p.link.startsWith(`https://github.com/${r.owner}/${r.repo}/`)) return { none: "This check isn't a GitHub Actions job, so its log is on its own page." };
  const found = await machineToken();
  if (!found) throw new Error("Connect GitHub first.");
  const res = await fetch(`${apiBase()}${r.repoRoute}/actions/jobs/${m[2]}/logs`, {
    headers: { Authorization: `Bearer ${found.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "friday" },
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 404 || res.status === 410) return { none: "GitHub has no log for this one yet, or it has expired." };
  if (!res.ok) throw new Error(res.status === 401 ? "GitHub didn't accept the login on this computer. Connect GitHub again." : `GitHub answered ${res.status}.`);
  if (Number(res.headers.get("content-length") ?? 0) > 25_000_000) return { none: "This log is too large to show here. Open it on GitHub." };
  const text = await res.text();
  const cut = trimLog(text, Math.min(Math.max(Math.floor(p.lines ?? 40), 5), 400));
  return cut.lines.length ? cut : { none: "The log is empty." };
}

// ── actions ──────────────────────────────────────────────────────────

export type PanelAction = "close" | "reopen" | "convert_draft" | "delete_branch" | "auto_merge" | "auto_merge_off" | "revert" | "queue" | "resolve_thread" | "unresolve_thread" | "reply_thread" | "comment" | "request_review" | "rerun_check";
export const PANEL_ACTIONS: readonly string[] = ["close", "reopen", "convert_draft", "delete_branch", "auto_merge", "auto_merge_off", "revert", "queue", "resolve_thread", "unresolve_thread", "reply_thread", "comment", "request_review", "rerun_check"];

export interface PanelParams {
  url: string;
  action: PanelAction;
  method?: string;
  body?: string;
  head?: string;
  id?: string;
  thread?: string;
  reviewers?: string[];
  link?: string;
}

const METHOD = { squash: "SQUASH", merge: "MERGE", rebase: "REBASE" } as const;

/** The pull request's node id and, for a branch, its head: asked of GitHub when the page didn't send them. */
async function look(r: ReturnType<typeof ref>, id?: string) {
  const pr = await githubRest<{ node_id?: string; head?: { ref?: string; repo?: { full_name?: string } | null }; base?: { ref?: string; repo?: { full_name?: string; default_branch?: string } }; merged?: boolean; state?: string }>("GET", r.route);
  const node = id && ID.test(id) ? id : pr.node_id;
  if (!node) throw new Error("GitHub didn't say which pull request that is.");
  return { pr, node };
}

export async function panelAct(p: PanelParams): Promise<{ ok: true; note?: string; url?: string }> {
  const r = ref(p.url);
  const head = /^[0-9a-f]{7,64}$/i.test(p.head ?? "") ? p.head : undefined;
  switch (p.action) {
    case "close":
    case "reopen": {
      await githubRest("PATCH", r.route, { state: p.action === "close" ? "closed" : "open" });
      return { ok: true, note: p.action === "close" ? "Closed." : "Reopened." };
    }
    case "convert_draft": {
      const { node } = await look(r, p.id);
      await githubGraphql("mutation($id: ID!) { convertPullRequestToDraft(input: { pullRequestId: $id }) { clientMutationId } }", { id: node });
      return { ok: true, note: "Back to a draft." };
    }
    case "delete_branch": {
      const { pr } = await look(r, p.id);
      const name = pr.head?.ref;
      if (!name) throw new Error("GitHub didn't say which branch that is.");
      // Only a merged or closed pull request's own branch, in this repository: never a fork's, never the one it went into.
      if (pr.state === "open") throw new Error("Close or merge the pull request first: its branch is still in use.");
      if (!pr.head?.repo || pr.head.repo.full_name?.toLowerCase() !== `${r.owner}/${r.repo}`.toLowerCase()) throw new Error("Its branch is in a fork, so it isn't this repository's to delete.");
      if (name === pr.base?.ref || name === pr.base?.repo?.default_branch) throw new Error(`${name} is the branch it went into: Friday won't delete that.`);
      await githubRest("DELETE", `${r.repoRoute}/git/refs/heads/${name.split("/").map(encodeURIComponent).join("/")}`);
      return { ok: true, note: `Deleted ${name}.` };
    }
    case "auto_merge": {
      const { node } = await look(r, p.id);
      const method = METHOD[(["squash", "merge", "rebase"].includes(p.method ?? "") ? p.method : "squash") as keyof typeof METHOD];
      await githubGraphql("mutation($id: ID!, $m: PullRequestMergeMethod!, $h: GitObjectID) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $m, expectedHeadOid: $h }) { clientMutationId } }", { id: node, m: method, h: head ?? null });
      return { ok: true, note: "Auto-merge is on: it merges when the checks pass." };
    }
    case "auto_merge_off": {
      const { node } = await look(r, p.id);
      await githubGraphql("mutation($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { clientMutationId } }", { id: node });
      return { ok: true, note: "Auto-merge is off." };
    }
    case "queue": {
      const { node } = await look(r, p.id);
      await githubGraphql("mutation($id: ID!, $h: GitObjectID) { enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $h }) { clientMutationId } }", { id: node, h: head ?? null });
      return { ok: true, note: "Added to the merge queue." };
    }
    case "revert": {
      const { pr, node } = await look(r, p.id);
      if (!pr.merged && pr.state !== "closed") throw new Error("Only a merged pull request can be reverted.");
      const got = await githubGraphql<{ revertPullRequest?: { revertPullRequest?: { url?: string } | null } }>("mutation($id: ID!) { revertPullRequest(input: { pullRequestId: $id }) { revertPullRequest { url } } }", { id: node });
      const url = got.revertPullRequest?.revertPullRequest?.url;
      return { ok: true, note: "Opened a pull request that reverts it.", ...(url ? { url } : {}) };
    }
    case "resolve_thread":
    case "unresolve_thread": {
      if (!ID.test(p.thread ?? "")) throw new Error("That isn't a review thread.");
      const m = p.action === "resolve_thread" ? "resolveReviewThread" : "unresolveReviewThread";
      await githubGraphql(`mutation($id: ID!) { ${m}(input: { threadId: $id }) { thread { id } } }`, { id: p.thread });
      return { ok: true, note: p.action === "resolve_thread" ? "Resolved." : "Reopened the thread." };
    }
    case "reply_thread": {
      const body = (p.body ?? "").trim().slice(0, 8000);
      if (!ID.test(p.thread ?? "")) throw new Error("That isn't a review thread.");
      if (!body) throw new Error("Write the reply first.");
      await githubGraphql("mutation($id: ID!, $b: String!) { addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $id, body: $b }) { comment { id } } }", { id: p.thread, b: body });
      return { ok: true, note: "Replied." };
    }
    case "comment": {
      const body = (p.body ?? "").trim().slice(0, 8000);
      if (!body) throw new Error("Write the comment first.");
      await githubRest("POST", `${r.repoRoute}/issues/${r.number}/comments`, { body });
      return { ok: true, note: "Commented." };
    }
    case "request_review": {
      const who = (p.reviewers ?? []).filter((l) => LOGIN.test(l)).slice(0, 10);
      if (!who.length) throw new Error("Name who should review it.");
      await githubRest("POST", `${r.route}/requested_reviewers`, { reviewers: who });
      return { ok: true, note: `Asked ${who.join(", ")} to review.` };
    }
    case "rerun_check": {
      const m = JOB.exec(p.link ?? "");
      if (!m || !(p.link ?? "").startsWith(`https://github.com/${r.owner}/${r.repo}/`)) throw new Error("Only a GitHub Actions check can be run again from here.");
      await githubRest("POST", `${r.repoRoute}/actions/jobs/${m[2]}/rerun`);
      return { ok: true, note: "Running it again." };
    }
  }
  throw new Error("Unknown action.");
}
