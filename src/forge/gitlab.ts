import type { PrComment } from "../pr-feedback.js";
import { tailLog, type CheckFailure } from "../pr-checks.js";
import { trimLog, type PrExtra, type PrThread } from "../pr-panel-state.js";
import type { PrCommit, PrFile } from "../runner/pr-actions.js";
import { apiBase, forgetToken as forgetFor, gitlabStatus, knownHosts as hostsKnown, tokenFor as tokenForHost } from "../runner/gitlab-auth.js";
import { parseChangeUrl, wordsOf, type ChangeRef } from "./detect.js";
import { newChangeUrl, parseRemote, splitRemote } from "./remote.js";
import type { ActParams, ActResult, Forge } from "./types.js";

/**
 * GitLab, over its REST API v4 with a personal access token (gitlab.com or a self-hosted server), mapped onto the same states the
 * pull request panel reads for GitHub, so the panel and the Changes tab work as they are.
 *
 * What GitLab calls what GitHub does not: a pull request is a merge request, a check is a job of the merge request's pipeline, a review
 * thread is a resolvable discussion, auto-merge is "merge when pipeline succeeds", and a draft is a title that starts with "Draft:".
 * Merge trains (GitHub's merge queue) are not connected: `queue` stays off. Endpoint shapes follow GitLab's REST documentation; the
 * reading of detailed_merge_status and the discussion and draft-note shapes were checked against T3 Code's GitLab driver (MIT,
 * https://github.com/pingdotgg/t3code, packages/source-control-gitlab), whose logic this is a rewrite of, in Friday's own shapes.
 */

// ── asking GitLab ────────────────────────────────────────────────────

interface Target {
  host: string;
  scheme: "http" | "https";
}
const enc = encodeURIComponent;
const projectRoute = (r: ChangeRef) => `/projects/${enc(r.project)}`;
const mrRoute = (r: ChangeRef) => `${projectRoute(r)}/merge_requests/${r.number}`;

function ref(url: string): ChangeRef {
  const r = parseChangeUrl(url);
  if (!r || r.kind !== "gitlab") throw new Error("That isn't a GitLab merge request link.");
  return r;
}

/** GitLab's reasons come as {message: "..."}, {message: {field: ["..."]}}, {error: "..."} or {error_description}. */
function whyOf(j: Record<string, unknown>): string {
  const m = j.message ?? j.error_description ?? j.error;
  if (typeof m === "string") return m;
  if (Array.isArray(m)) return m.map(String).join("; ");
  if (m && typeof m === "object") return Object.entries(m as Record<string, unknown>).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(", ") : String(v)}`).join("; ");
  return "";
}

interface Reply<T> {
  data: T;
  /** There is a next page. */
  more: boolean;
  status: number;
}

/** A call to GitLab as this computer's login. Errors are GitLab's own words, made readable; the token is never in one. */
async function call<T>(t: Target, method: string, route: string, body?: unknown, o: { text?: boolean; missing?: boolean } = {}): Promise<Reply<T>> {
  const found = await tokenForHost(t.host);
  if (!found) throw new Error("Connect GitLab first: add a personal access token in Settings.");
  const r = await fetch(`${apiBase(t.host, t.scheme)}${route}`, {
    method,
    headers: { "PRIVATE-TOKEN": found.token, Accept: "application/json", "User-Agent": "friday", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20_000),
  });
  const more = !!r.headers.get("x-next-page");
  if (o.missing && r.status === 404) return { data: undefined as T, more: false, status: 404 };
  if (r.status === 204) return { data: undefined as T, more, status: 204 };
  if (o.text && r.ok) return { data: (await r.text()) as T, more, status: r.status };
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) {
    if (r.status === 401) forgetFor(t.host);
    const why = whyOf(j);
    throw new Error(
      r.status === 401
        ? `${t.host} didn't accept the login on this computer. Connect GitLab again.`
        : r.status === 403 && /scope/i.test(why)
          ? `The GitLab token doesn't have the api scope. Make a new one with it and connect again.`
          : r.status === 429
            ? "GitLab answered 429: too many requests."
            : why || `GitLab answered ${r.status}.`,
    );
  }
  return { data: j as unknown as T, more, status: r.status };
}
const get = async <T>(t: Target, route: string, o?: { text?: boolean; missing?: boolean }) => (await call<T>(t, "GET", route, undefined, o)).data;

/** Every page of a list, up to `pages` of a hundred. */
async function all<T>(t: Target, route: string, pages = 3): Promise<{ items: T[]; more: boolean }> {
  const items: T[] = [];
  let more = false;
  for (let page = 1; page <= pages; page++) {
    const r = await call<T[]>(t, "GET", `${route}${route.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    items.push(...(Array.isArray(r.data) ? r.data : []));
    more = r.more;
    if (!r.more) break;
  }
  return { items, more };
}

// ── what GitLab sends ────────────────────────────────────────────────

interface Person {
  username?: string;
  name?: string;
  avatar_url?: string;
}
export interface RawMr {
  iid?: number;
  title?: string;
  description?: string | null;
  state?: string;
  draft?: boolean;
  work_in_progress?: boolean;
  source_branch?: string;
  target_branch?: string;
  sha?: string;
  merge_commit_sha?: string | null;
  squash_commit_sha?: string | null;
  merged_at?: string | null;
  closed_at?: string | null;
  created_at?: string;
  updated_at?: string;
  author?: Person | null;
  merged_by?: Person | null;
  merge_user?: Person | null;
  labels?: (string | { name?: string; color?: string })[];
  assignees?: Person[];
  reviewers?: Person[];
  detailed_merge_status?: string | null;
  has_conflicts?: boolean;
  merge_when_pipeline_succeeds?: boolean;
  user_notes_count?: number;
  changes_count?: string | null;
  head_pipeline?: RawPipeline | null;
  source_project_id?: number;
  target_project_id?: number;
  diff_refs?: { base_sha?: string; start_sha?: string; head_sha?: string } | null;
  web_url?: string;
  squash?: boolean;
  force_remove_source_branch?: boolean | null;
}
interface RawPipeline {
  id?: number;
  status?: string;
  web_url?: string;
  created_at?: string;
  updated_at?: string;
}
export interface RawJob {
  id?: number;
  name?: string;
  stage?: string;
  status?: string;
  allow_failure?: boolean;
  web_url?: string;
  started_at?: string | null;
  finished_at?: string | null;
}
export interface RawProject {
  merge_method?: string;
  squash_option?: string;
  only_allow_merge_if_pipeline_succeeds?: boolean;
  remove_source_branch_after_merge?: boolean;
  default_branch?: string;
}
interface RawNote {
  id?: number;
  type?: string | null;
  body?: string;
  author?: Person | null;
  created_at?: string;
  system?: boolean;
  resolvable?: boolean;
  resolved?: boolean;
  position?: { new_path?: string; old_path?: string; new_line?: number | null; old_line?: number | null } | null;
}
export interface RawDiscussion {
  id?: string;
  individual_note?: boolean;
  notes?: RawNote[];
}

const time = (v?: string | null) => (v && Number.isFinite(Date.parse(v)) ? Date.parse(v) : 0);

// ── the pure mappings, exported for the tests ───────────────────────

export const mrState = (mr: RawMr): "open" | "closed" | "merged" => (mr.state === "merged" || (mr.merged_at && mr.state !== "opened") ? "merged" : mr.state === "closed" ? "closed" : "open");
export const isDraft = (mr: RawMr): boolean => !!(mr.draft || mr.work_in_progress || DRAFT.test(mr.title ?? ""));
const DRAFT = /^\s*(?:\[draft\]|\(draft\)|draft:)\s*/i;

/** GitLab's detailed_merge_status as GitHub's mergeStateStatus: the words the panel's buttons are chosen by. */
export function mergeStateOf(mr: RawMr): string {
  const d = String(mr.detailed_merge_status ?? "").toLowerCase();
  if (isDraft(mr) || d === "draft_status") return "DRAFT";
  if (mr.has_conflicts || d === "conflict") return "DIRTY";
  if (d === "need_rebase") return "BEHIND";
  if (d === "mergeable") return "CLEAN";
  if (!d || d === "checking" || d === "unchecked" || d === "preparing") return "UNKNOWN";
  return "BLOCKED";
}
export function mergeableOf(mr: RawMr): "MERGEABLE" | "CONFLICTING" | "UNKNOWN" {
  const d = String(mr.detailed_merge_status ?? "").toLowerCase();
  if (mr.has_conflicts || d === "conflict") return "CONFLICTING";
  if (!d || d === "checking" || d === "unchecked" || d === "preparing") return "UNKNOWN";
  return "MERGEABLE";
}

/** Why GitLab says a merge request can't be merged yet, in words (detailed_merge_status). */
export function blockedWords(status: string | null | undefined): string {
  switch (String(status ?? "").toLowerCase()) {
    case "ci_must_pass":
      return "its pipeline has to pass first";
    case "ci_still_running":
      return "its pipeline is still running";
    case "not_approved":
      return "it needs an approval first";
    case "requested_changes":
      return "a reviewer asked for changes";
    case "discussions_not_resolved":
      return "its discussions aren't all resolved";
    case "draft_status":
      return "it is a draft: mark it ready first";
    case "conflict":
      return "it has conflicts with its base";
    case "need_rebase":
      return "it needs to be rebased on its base first";
    case "external_status_checks":
      return "an external status check hasn't passed";
    case "jira_association_missing":
      return "it needs a Jira issue linked";
    case "blocked_status":
      return "another merge request blocks it";
    case "checking":
    case "unchecked":
      return "GitLab hasn't finished checking it";
    case "not_open":
      return "it isn't open";
    default:
      return "";
  }
}

const RUNNING = new Set(["created", "pending", "running", "preparing", "waiting_for_resource", "scheduled", "waiting_for_callback", "canceling"]);
export interface Check {
  name: string;
  workflowName?: string;
  status: string;
  conclusion: string;
  startedAt?: string;
  completedAt?: string;
  detailsUrl?: string;
  jobId?: number;
  required: boolean;
}
/** One job as a check, in the words gh's statusCheckRollup uses (pr-detail.ts checkState reads them). */
export function jobCheck(j: RawJob): Check {
  const s = String(j.status ?? "").toLowerCase();
  const done = (conclusion: string) => ({ status: "COMPLETED", conclusion });
  const w = RUNNING.has(s) ? { status: "IN_PROGRESS", conclusion: "" } : s === "success" ? done("SUCCESS") : s === "failed" ? done(j.allow_failure ? "NEUTRAL" : "FAILURE") : s === "canceled" ? done("CANCELLED") : s === "skipped" ? done("SKIPPED") : done("NEUTRAL");
  return {
    name: String(j.name ?? "").slice(0, 200),
    ...(j.stage ? { workflowName: String(j.stage).slice(0, 200) } : {}),
    ...w,
    ...(j.started_at ? { startedAt: j.started_at } : {}),
    ...(j.finished_at ? { completedAt: j.finished_at } : {}),
    ...(j.web_url ? { detailsUrl: j.web_url } : {}),
    ...(j.id ? { jobId: j.id } : {}),
    required: !j.allow_failure,
  };
}
/** A pipeline with no jobs (one that failed to start: bad config) still says how it ended. */
export function pipelineCheck(p: RawPipeline): Check {
  return { ...jobCheck({ name: "pipeline", status: p.status, web_url: p.web_url, started_at: p.created_at, finished_at: p.updated_at }), required: true };
}

/** The review threads: GitLab's resolvable discussions. A plain comment on the merge request is not one. */
export function threadsOf(ds: RawDiscussion[]): PrThread[] {
  const out: PrThread[] = [];
  for (const d of ds) {
    const notes = (d.notes ?? []).filter((n) => !n.system);
    const first = notes[0];
    if (!d.id || !first || d.individual_note || !notes.some((n) => n.resolvable)) continue;
    const pos = notes.find((n) => n.position)?.position;
    out.push({
      id: String(d.id),
      resolved: notes.filter((n) => n.resolvable).every((n) => n.resolved),
      outdated: false,
      path: String(pos?.new_path ?? pos?.old_path ?? "").slice(0, 400),
      line: typeof pos?.new_line === "number" ? pos.new_line : typeof pos?.old_line === "number" ? pos.old_line : null,
      canResolve: notes.some((n) => n.resolvable),
      comments: notes.map((n) => ({ author: String(n.author?.username ?? "someone").slice(0, 60), body: String(n.body ?? "").slice(0, 4000), at: time(n.created_at) })),
    });
  }
  return out;
}

/** The panel's PrExtra from GitLab's pieces. Nothing from it is trusted to be there. */
export function extraOf(p: { mr: RawMr; project: RawProject; discussions: RawDiscussion[]; discussionsMore?: boolean; checks: Check[]; viewer: string; branchGone: boolean }): PrExtra {
  const { mr, project } = p;
  const state = mrState(mr);
  const threads = threadsOf(p.discussions);
  const mm = project.merge_method ?? "merge";
  const squashOpt = project.squash_option ?? "default_off";
  const required = project.only_allow_merge_if_pipeline_succeeds ? [...new Set(p.checks.filter((c) => c.required && c.name !== "pipeline").map((c) => c.name))].sort() : [];
  return {
    head: String(mr.sha ?? mr.diff_refs?.head_sha ?? ""),
    state,
    draft: isDraft(mr),
    mergeable: mergeableOf(mr) === "MERGEABLE" ? "mergeable" : mergeableOf(mr) === "CONFLICTING" ? "conflicting" : "unknown",
    mergeState: mergeStateOf(mr),
    autoMerge: mr.merge_when_pipeline_succeeds ? { method: mr.squash ? "squash" : "merge", by: String(mr.merge_user?.username ?? "") } : null,
    // "Merge when pipeline succeeds" waits for a pipeline: with none there is nothing to wait for.
    autoMergeAllowed: !!mr.head_pipeline || p.checks.length > 0,
    queue: false,
    inQueue: false,
    methods: { squash: squashOpt !== "never", merge: mm !== "ff" && squashOpt !== "always", rebase: mm !== "merge" },
    required,
    threads: threads.slice(0, 60),
    threadsMore: threads.length > 60 || !!p.discussionsMore,
    viewer: p.viewer,
    branchGone: p.branchGone,
    fork: !!mr.source_project_id && !!mr.target_project_id && mr.source_project_id !== mr.target_project_id,
    ...(state === "merged" && (mr.merge_commit_sha || mr.squash_commit_sha) ? { mergeCommit: String(mr.merge_commit_sha || mr.squash_commit_sha) } : {}),
    deleteOnMerge: !!(project.remove_source_branch_after_merge || mr.force_remove_source_branch),
  };
}

/** GitLab's job log: its section markers and colours dropped, and its own "ERROR:" lines read as the errors trimLog ends at. */
export function cleanTrace(raw: string): string {
  return raw
    .replace(/section_(?:start|end):\d+:[\w.-]+\r?\u001b\[0K/g, "")
    .split(/\r?\n/)
    .map((l) => l.replace(/\r/g, "\n").split("\n").pop() ?? "")
    .map((l) => l.replace(/^ERROR: /, "##[error]"))
    .join("\n");
}

const JOB_LINK = /\/-\/jobs\/(\d+)(?:[/?#]|$)/;
/** The job a check's link names, when the link is on this project's own host (never a link some other host merely claims). */
function jobOf(r: ChangeRef, link: string | undefined): string | null {
  const m = JOB_LINK.exec(link ?? "");
  if (!m) return null;
  try {
    const u = new URL(link!);
    return u.host.toLowerCase() === r.host && u.pathname.startsWith(`/${r.project}/-/jobs/`) ? m[1]! : null;
  } catch {
    return null;
  }
}

const ID = /^[\w=+/-]{4,120}$/;
const LOGIN = /^[A-Za-z0-9_](?:[A-Za-z0-9_.-]{0,254})$/;

// ── reading ──────────────────────────────────────────────────────────

const targetOf = (r: ChangeRef): Target => ({ host: r.host, scheme: r.scheme });

/** The merge request's checks: the jobs of its pipeline, or the pipeline itself when it has none. */
async function checksOf(r: ChangeRef, mr: RawMr): Promise<{ checks: Check[]; pipeline: RawPipeline | null }> {
  const t = targetOf(r);
  let pipeline = mr.head_pipeline ?? null;
  if (!pipeline) {
    const list = await get<RawPipeline[]>(t, `${mrRoute(r)}/pipelines`).catch(() => [] as RawPipeline[]);
    pipeline = Array.isArray(list) && list[0] ? list[0] : null;
  }
  if (!pipeline?.id) return { checks: [], pipeline };
  const jobs = (await all<RawJob>(t, `${projectRoute(r)}/pipelines/${pipeline.id}/jobs`, 2).catch(() => ({ items: [] as RawJob[] }))).items;
  return { checks: jobs.length ? jobs.map(jobCheck).filter((c) => c.name) : [pipelineCheck(pipeline)], pipeline };
}

async function approvals(r: ChangeRef): Promise<{ left: number; required: number; by: Person[] } | null> {
  const a = await get<{ approvals_left?: number; approvals_required?: number; approved_by?: { user?: Person }[] }>(targetOf(r), `${mrRoute(r)}/approvals`).catch(() => null);
  if (!a) return null;
  return { left: Number(a.approvals_left ?? 0), required: Number(a.approvals_required ?? 0), by: (a.approved_by ?? []).map((x) => x.user ?? {}).filter((u) => u.username) };
}

const person = (p?: Person | null) => (p?.username ? { login: p.username, ...(p.name ? { name: p.name } : {}) } : null);

function reviewDecision(mr: RawMr, a: Awaited<ReturnType<typeof approvals>>): string {
  const d = String(mr.detailed_merge_status ?? "").toLowerCase();
  if (d === "requested_changes") return "CHANGES_REQUESTED";
  if (d === "not_approved" || (a && a.left > 0)) return "REVIEW_REQUIRED";
  return a?.by.length ? "APPROVED" : "";
}

const countLines = (diff: string) => {
  let add = 0;
  let del = 0;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+") && !l.startsWith("+++")) add++;
    else if (l.startsWith("-") && !l.startsWith("---")) del++;
  }
  return { additions: add, deletions: del };
};

interface RawDiff {
  old_path?: string;
  new_path?: string;
  new_file?: boolean;
  renamed_file?: boolean;
  deleted_file?: boolean;
  diff?: string;
}
async function diffsOf(r: ChangeRef): Promise<{ items: RawDiff[]; more: boolean }> {
  const t = targetOf(r);
  try {
    return await all<RawDiff>(t, `${mrRoute(r)}/diffs`);
  } catch (e) {
    // Before GitLab 15.7 there is no /diffs: the merge request's changes are the same list, in one answer.
    if (!/404|Not Found/i.test((e as Error).message)) throw e;
    const c = await get<{ changes?: RawDiff[] }>(t, `${mrRoute(r)}/changes`);
    return { items: c.changes ?? [], more: false };
  }
}

const errorOf = (e: unknown) => ({ error: (e as Error).message });

// ── the driver ───────────────────────────────────────────────────────

export const gitlabForge: Forge = {
  kind: "gitlab",
  words: wordsOf("gitlab"),

  async account(host) {
    const s = await gitlabStatus(host || "gitlab.com");
    return { connected: s.connected, host: s.host, ...(s.login ? { login: s.login } : {}), ...(s.avatar ? { avatar: s.avatar } : {}), ...(s.source ? { source: s.source } : {}), ...(s.error ? { error: s.error } : {}) };
  },

  async create(i) {
    const repo = parseRemote(i.remote, await hostsKnown());
    if (!repo || repo.kind !== "gitlab") return { url: null, why: "this remote isn't a GitLab project" };
    const scheme = /^http:\/\//i.test(i.remote.trim()) ? "http" : "https";
    const t: Target = { host: repo.host, scheme };
    if (!(await tokenForHost(repo.host))) return { url: null, why: `GitLab isn't connected on this computer (Settings, GitLab: add a personal access token for ${repo.host})` };
    const route = `/projects/${enc(repo.project)}/merge_requests`;
    try {
      const title = (i.draft && !DRAFT.test(i.title) ? `Draft: ${i.title}` : i.title).slice(0, 250);
      const made = await call<{ web_url?: string }>(t, "POST", route, { source_branch: i.branch, target_branch: i.base, title, description: i.body.slice(0, 1_000_000) });
      return made.data.web_url ? { url: made.data.web_url, why: "" } : { url: null, why: "GitLab didn't say where the merge request is" };
    } catch (e) {
      // Already open is as good as created: the link is what people want.
      const open = await get<{ web_url?: string }[]>(t, `${route}?state=opened&source_branch=${enc(i.branch)}&target_branch=${enc(i.base)}`).catch(() => []);
      if (Array.isArray(open) && open[0]?.web_url) return { url: open[0].web_url, why: "" };
      return { url: null, why: (e as Error).message };
    }
  },
  newChangeUrl(remote, base, branch) {
    // Only asked for a remote already found to be GitLab's (forgeOfRemote), so its host is taken as it is.
    const s = splitRemote(remote);
    const parts = s?.path.split("/").filter(Boolean) ?? [];
    return s && parts.length >= 2 ? newChangeUrl({ kind: "gitlab", host: s.host, project: parts.join("/") }, base, branch, /^http:\/\//i.test(remote.trim()) ? "http" : "https") : null;
  },

  async statusJson(_ctx, url) {
    try {
      const r = ref(url);
      const mr = await get<RawMr>(targetOf(r), mrRoute(r));
      const [{ checks }, appr] = await Promise.all([checksOf(r, mr), approvals(r)]);
      const state = mrState(mr);
      return {
        state: state.toUpperCase(),
        isDraft: isDraft(mr),
        reviewDecision: reviewDecision(mr, appr),
        statusCheckRollup: checks.map(rollup),
        mergeable: mergeableOf(mr),
        mergeStateStatus: mergeStateOf(mr),
        ...(mr.merged_at ? { mergedAt: mr.merged_at } : {}),
        headRefOid: String(mr.sha ?? ""),
      };
    } catch (e) {
      return errorOf(e);
    }
  },

  async detailJson(_ctx, url) {
    try {
      const r = ref(url);
      const t = targetOf(r);
      const mr = await get<RawMr>(t, `${mrRoute(r)}?with_labels_details=true`);
      const [{ checks }, appr, diffs, commits, closes] = await Promise.all([
        checksOf(r, mr),
        approvals(r),
        diffsOf(r).catch(() => ({ items: [] as RawDiff[], more: false })),
        all<{ id?: string; title?: string; author_name?: string; committed_date?: string; authored_date?: string }>(t, `${mrRoute(r)}/commits`).catch(() => ({ items: [], more: false })),
        get<{ iid?: number; web_url?: string }[]>(t, `${mrRoute(r)}/closes_issues`).catch(() => []),
      ]);
      const sums = diffs.items.map((d) => countLines(d.diff ?? ""));
      const state = mrState(mr);
      const approvedBy = new Set((appr?.by ?? []).map((u) => u.username));
      const parts = r.project.split("/");
      // GitLab lists newest first: gh's list, and the panel's, is oldest first.
      const ordered = [...commits.items].reverse();
      const changed = Number.parseInt(String(mr.changes_count ?? ""), 10);
      return {
        number: mr.iid ?? r.number,
        title: mr.title ?? "",
        body: mr.description ?? "",
        state: state.toUpperCase(),
        isDraft: isDraft(mr),
        author: person(mr.author),
        baseRefName: mr.target_branch ?? "",
        headRefName: mr.source_branch ?? "",
        createdAt: mr.created_at ?? "",
        updatedAt: mr.updated_at ?? "",
        ...(mr.merged_at ? { mergedAt: mr.merged_at } : {}),
        ...(mr.closed_at && state === "closed" ? { closedAt: mr.closed_at } : {}),
        ...(state === "merged" && person(mr.merged_by ?? mr.merge_user) ? { mergedBy: person(mr.merged_by ?? mr.merge_user) } : {}),
        ...(state === "merged" && (mr.merge_commit_sha || mr.squash_commit_sha) ? { mergeCommit: { oid: mr.merge_commit_sha || mr.squash_commit_sha } } : {}),
        additions: sums.reduce((n, s) => n + s.additions, 0),
        deletions: sums.reduce((n, s) => n + s.deletions, 0),
        changedFiles: Number.isFinite(changed) && changed >= diffs.items.length ? changed : diffs.items.length,
        labels: (mr.labels ?? []).map((l) => (typeof l === "string" ? { name: l, color: "888888" } : { name: String(l.name ?? ""), color: String(l.color ?? "888888").replace(/^#/, "") })),
        assignees: (mr.assignees ?? []).map(person).filter(Boolean),
        reviewRequests: (mr.reviewers ?? []).filter((u) => !approvedBy.has(u.username)).map(person).filter(Boolean),
        latestReviews: (appr?.by ?? []).map((u) => ({ author: person(u), state: "APPROVED", body: "" })),
        closingIssuesReferences: (closes ?? []).filter((i) => i.iid && i.web_url).map((i) => ({ number: i.iid, url: i.web_url, repository: { name: parts.at(-1), owner: { login: parts.slice(0, -1).join("/") } } })),
        commits: ordered.map((c) => ({ oid: c.id ?? "", messageHeadline: (c.title ?? "").slice(0, 300), authors: [{ name: c.author_name ?? "" }], committedDate: c.committed_date ?? c.authored_date ?? "" })),
        files: diffs.items.map((d) => ({ path: d.new_path ?? d.old_path ?? "", additions: countLines(d.diff ?? "").additions, deletions: countLines(d.diff ?? "").deletions, changeType: d.new_file ? "ADDED" : d.deleted_file ? "DELETED" : d.renamed_file ? "RENAMED" : "MODIFIED" })),
        statusCheckRollup: checks.map(rollup),
        comments: Number(mr.user_notes_count ?? 0),
        mergeStateStatus: mergeStateOf(mr),
      };
    } catch (e) {
      return errorOf(e);
    }
  },

  async failures(_ctx, url) {
    try {
      const r = ref(url);
      const t = targetOf(r);
      const mr = await get<RawMr>(t, mrRoute(r));
      const { checks } = await checksOf(r, mr);
      const pending = checks.filter((c) => c.status !== "COMPLETED").length;
      const bad = checks.filter((c) => c.conclusion === "FAILURE" || c.conclusion === "CANCELLED").slice(0, 3);
      const failures: CheckFailure[] = [];
      for (const c of bad) {
        const f: CheckFailure = { name: c.name, ...(c.workflowName ? { workflow: c.workflowName } : {}), ...(c.detailsUrl ? { link: c.detailsUrl } : {}), ...(c.conclusion === "CANCELLED" ? { outcome: "cancelled" } : {}) };
        if (c.jobId && c.conclusion === "FAILURE") {
          const log = await get<string>(t, `${projectRoute(r)}/jobs/${c.jobId}/trace`, { text: true, missing: true }).catch(() => "");
          if (log && log.trim()) f.log = tailLog(trimLog(cleanTrace(log), 400).lines.join("\n"));
        }
        failures.push(f);
      }
      return { failures, pending };
    } catch (e) {
      return errorOf(e);
    }
  },

  async feedback(_ctx, url) {
    try {
      const r = ref(url);
      const t = targetOf(r);
      const [ds, members, appr] = await Promise.all([
        all<RawDiscussion>(t, `${mrRoute(r)}/discussions`),
        // Who can write to the project: a comment is an instruction to the agent once passed on, so only a writer's is (pr-feedback.ts fromWriter). Developer (30) and up.
        all<{ username?: string; access_level?: number }>(t, `${projectRoute(r)}/members/all`, 5).catch(() => ({ items: [] as { username?: string; access_level?: number }[], more: false })),
        approvals(r),
      ]);
      const level = new Map(members.items.map((m) => [String(m.username), Number(m.access_level ?? 0)]));
      const access = (u?: string): PrComment["access"] => (level.has(String(u)) ? (level.get(String(u))! >= 30 ? "write" : "read") : "read");
      const out: PrComment[] = [];
      for (const d of ds.items) {
        for (const n of d.notes ?? []) {
          const body = (n.body ?? "").trim();
          if (n.system || !body || n.id === undefined) continue;
          const inline = !!n.position;
          const pos = n.position;
          out.push({
            id: `g${n.id}`,
            author: n.author?.username ?? "someone",
            body: body.length > 1500 ? `${body.slice(0, 1500)}…` : body,
            kind: inline ? "inline" : "comment",
            ...(inline ? { path: pos?.new_path ?? pos?.old_path, ...(typeof (pos?.new_line ?? pos?.old_line) === "number" ? { line: (pos?.new_line ?? pos?.old_line) as number } : {}) } : {}),
            access: access(n.author?.username),
          });
        }
      }
      for (const u of appr?.by ?? []) out.push({ id: `a${u.username}`, author: String(u.username), body: "", kind: "review", state: "APPROVED", access: access(u.username) });
      return { comments: out };
    } catch (e) {
      return errorOf(e);
    }
  },

  async panel(p) {
    const r = ref(p.url);
    const t = targetOf(r);
    const [mr, project, me, ds] = await Promise.all([get<RawMr>(t, mrRoute(r)), get<RawProject>(t, projectRoute(r)), get<Person>(t, "/user").catch(() => ({}) as Person), all<RawDiscussion>(t, `${mrRoute(r)}/discussions`, 1)]);
    if (!mr || mr.iid === undefined) throw new Error("GitLab doesn't know that merge request.");
    const { checks } = await checksOf(r, mr);
    const state = mrState(mr);
    // Only a merged or closed one's branch is a question: has it been deleted since.
    let gone = false;
    if (state !== "open" && mr.source_branch && (!mr.source_project_id || mr.source_project_id === mr.target_project_id)) gone = (await call<unknown>(t, "GET", `${projectRoute(r)}/repository/branches/${enc(mr.source_branch)}`, undefined, { missing: true }).catch(() => ({ status: 200 }))).status === 404;
    return extraOf({ mr, project, discussions: ds.items, discussionsMore: ds.more, checks, viewer: String(me.username ?? ""), branchGone: gone });
  },

  async checkLog(p) {
    const r = ref(p.url);
    const job = jobOf(r, p.link);
    if (!job) return { none: "This check isn't a job of this project's pipeline, so its log is on its own page." };
    const text = await get<string>(targetOf(r), `${projectRoute(r)}/jobs/${job}/trace`, { text: true, missing: true });
    if (text === undefined) return { none: "GitLab has no log for this one yet, or it has expired." };
    const cut = trimLog(cleanTrace(text), Math.min(Math.max(Math.floor(p.lines ?? 40), 5), 400));
    return cut.lines.length ? cut : { none: "The log is empty." };
  },

  async files(p) {
    const r = ref(p.url);
    const d = await diffsOf(r);
    const files: PrFile[] = d.items.map((f) => ({
      path: f.new_path ?? f.old_path ?? "",
      status: f.new_file ? "added" : f.deleted_file ? "removed" : f.renamed_file ? "renamed" : "modified",
      ...countLines(f.diff ?? ""),
      ...(f.diff ? { patch: f.diff.slice(0, 60_000) } : {}),
    }));
    return { files };
  },

  async detail(p) {
    const r = ref(p.url);
    const t = targetOf(r);
    const [mr, commits] = await Promise.all([get<RawMr>(t, mrRoute(r)), all<{ id?: string; title?: string; message?: string; author_name?: string; committed_date?: string; authored_date?: string }>(t, `${mrRoute(r)}/commits`)]);
    const out: PrCommit[] = [...commits.items].reverse().map((c) => {
      const msg = c.message ?? c.title ?? "";
      const nl = msg.indexOf("\n");
      return { sha: c.id ?? "", title: (nl < 0 ? msg : msg.slice(0, nl)).slice(0, 300), body: (nl < 0 ? "" : msg.slice(nl + 1).trim()).slice(0, 4000), author: c.author_name ?? "", avatar: "", at: c.committed_date ?? c.authored_date ?? "" };
    });
    return { body: (mr.description ?? "").slice(0, 40_000), commits: out };
  },

  async act(p) {
    return act(p);
  },
};

const rollup = (c: Check) => ({ name: c.name, ...(c.workflowName ? { workflowName: c.workflowName } : {}), status: c.status, conclusion: c.conclusion, ...(c.startedAt ? { startedAt: c.startedAt } : {}), ...(c.completedAt ? { completedAt: c.completedAt } : {}), ...(c.detailsUrl ? { detailsUrl: c.detailsUrl } : {}) });

// ── what the person presses ──────────────────────────────────────────

async function titleOf(r: ChangeRef): Promise<{ title: string; mr: RawMr }> {
  const mr = await get<RawMr>(targetOf(r), mrRoute(r));
  return { title: String(mr.title ?? ""), mr };
}

/** A refusal to merge, in why GitLab says it can't: its own status in words where there is one. */
async function mergeRefusal(r: ChangeRef, e: Error): Promise<Error> {
  if (!/405|406|Method Not Allowed|cannot be merged/i.test(e.message)) return e;
  const mr = await get<RawMr>(targetOf(r), mrRoute(r)).catch(() => null);
  const why = blockedWords(mr?.detailed_merge_status);
  return new Error(why ? `GitLab can't merge it yet: ${why}.` : e.message);
}

async function act(p: ActParams): Promise<ActResult> {
  const r = ref(p.url);
  const t = targetOf(r);
  const head = /^[0-9a-f]{7,64}$/i.test(p.head ?? "") ? p.head : undefined;
  const body = (p.body ?? "").trim().slice(0, 8000);
  switch (p.action) {
    case "merge":
    case "auto_merge": {
      const squash = (p.method ?? "squash") === "squash";
      const auto = p.action === "auto_merge";
      try {
        // The head it was looked at with: if somebody pushed since, GitLab refuses rather than merging what nobody saw.
        const done = await call<RawMr>(t, "PUT", `${mrRoute(r)}/merge`, { squash, ...(head ? { sha: head } : {}), ...(auto ? { merge_when_pipeline_succeeds: true } : {}) });
        const merged = mrState(done.data) === "merged";
        return { ok: true, note: merged ? "Merged." : auto ? "Auto-merge is on: it merges when the pipeline succeeds." : "Merging." };
      } catch (e) {
        throw await mergeRefusal(r, e as Error);
      }
    }
    case "auto_merge_off":
      await call(t, "POST", `${mrRoute(r)}/cancel_merge_when_pipeline_succeeds`);
      return { ok: true, note: "Auto-merge is off." };
    case "queue":
      throw new Error("GitLab merge trains aren't connected to Friday yet. Merge it, or turn on auto-merge.");
    case "approve":
      await call(t, "POST", `${mrRoute(r)}/approve`, head ? { sha: head } : {});
      return { ok: true, note: "Approved." };
    case "request_changes": {
      if (!body) throw new Error("Say what should change.");
      // GitLab's API has no "request changes": a thread nobody has resolved is how a merge request is held back, so that is what it sends.
      await call(t, "POST", `${mrRoute(r)}/discussions`, { body });
      return { ok: true, note: "Sent as a thread to resolve. GitLab has no request-changes button in its API." };
    }
    case "ready": {
      const { title } = await titleOf(r);
      await call(t, "PUT", mrRoute(r), { title: title.replace(DRAFT, "") || title });
      return { ok: true, note: "Marked ready for review." };
    }
    case "convert_draft": {
      const { title } = await titleOf(r);
      if (!DRAFT.test(title)) await call(t, "PUT", mrRoute(r), { title: `Draft: ${title}` });
      return { ok: true, note: "Back to a draft." };
    }
    case "close":
    case "reopen":
      await call(t, "PUT", mrRoute(r), { state_event: p.action });
      return { ok: true, note: p.action === "close" ? "Closed." : "Reopened." };
    case "rerun": {
      const mr = await get<RawMr>(t, mrRoute(r));
      const id = mr.head_pipeline?.id;
      if (!id || !["failed", "canceled"].includes(String(mr.head_pipeline?.status))) throw new Error("Nothing to re-run: no job failed on the latest pipeline.");
      await call(t, "POST", `${projectRoute(r)}/pipelines/${id}/retry`);
      return { ok: true, note: "Re-running the failed jobs." };
    }
    case "rerun_check": {
      const job = jobOf(r, p.link);
      if (!job) throw new Error("Only a job of this project's pipeline can be run again from here.");
      await call(t, "POST", `${projectRoute(r)}/jobs/${job}/retry`);
      return { ok: true, note: "Running it again." };
    }
    case "update_branch":
      await call(t, "PUT", `${mrRoute(r)}/rebase`);
      return { ok: true, note: "Bringing it up to date with its base." };
    case "delete_branch": {
      const mr = await get<RawMr>(t, mrRoute(r));
      const name = mr.source_branch;
      if (!name) throw new Error("GitLab didn't say which branch that is.");
      // Only a merged or closed merge request's own branch, in this project: never a fork's, never the one it went into.
      if (mrState(mr) === "open") throw new Error("Close or merge the merge request first: its branch is still in use.");
      if (mr.source_project_id !== mr.target_project_id) throw new Error("Its branch is in a fork, so it isn't this project's to delete.");
      const project = await get<RawProject>(t, projectRoute(r));
      if (name === mr.target_branch || name === project.default_branch) throw new Error(`${name} is the branch it went into: Friday won't delete that.`);
      await call(t, "DELETE", `${projectRoute(r)}/repository/branches/${enc(name)}`);
      return { ok: true, note: `Deleted ${name}.` };
    }
    case "revert": {
      const mr = await get<RawMr>(t, mrRoute(r));
      const sha = mr.merge_commit_sha || mr.squash_commit_sha;
      if (mrState(mr) !== "merged" || !sha) throw new Error("Only a merged merge request can be reverted.");
      // A revert goes onto a branch of its own and is opened as a merge request: nothing changes on the base until that one is merged.
      const branch = `revert-mr-${r.number}-${sha.slice(0, 8)}`;
      await call(t, "POST", `${projectRoute(r)}/repository/branches`, { branch, ref: mr.target_branch });
      await call(t, "POST", `${projectRoute(r)}/repository/commits/${sha}/revert`, { branch });
      const made = await call<{ web_url?: string }>(t, "POST", `${projectRoute(r)}/merge_requests`, { source_branch: branch, target_branch: mr.target_branch, title: `Revert "${String(mr.title ?? "").slice(0, 200)}"`, description: `Reverts !${r.number}.` });
      return { ok: true, note: "Opened a merge request that reverts it.", ...(made.data.web_url ? { url: made.data.web_url } : {}) };
    }
    case "resolve_thread":
    case "unresolve_thread":
      if (!ID.test(p.thread ?? "")) throw new Error("That isn't a review thread.");
      await call(t, "PUT", `${mrRoute(r)}/discussions/${enc(p.thread!)}`, { resolved: p.action === "resolve_thread" });
      return { ok: true, note: p.action === "resolve_thread" ? "Resolved." : "Reopened the thread." };
    case "reply_thread":
      if (!ID.test(p.thread ?? "")) throw new Error("That isn't a review thread.");
      if (!body) throw new Error("Write the reply first.");
      await call(t, "POST", `${mrRoute(r)}/discussions/${enc(p.thread!)}/notes`, { body });
      return { ok: true, note: "Replied." };
    case "comment":
      if (!body) throw new Error("Write the comment first.");
      await call(t, "POST", `${mrRoute(r)}/notes`, { body });
      return { ok: true, note: "Commented." };
    case "request_review": {
      const who = (p.reviewers ?? []).filter((l) => LOGIN.test(l)).slice(0, 10);
      if (!who.length) throw new Error("Name who should review it.");
      const ids: number[] = [];
      for (const l of who) {
        const found = await get<{ id?: number }[]>(t, `/users?username=${enc(l)}`);
        if (!found?.[0]?.id) throw new Error(`GitLab doesn't know ${l}.`);
        ids.push(found[0].id);
      }
      const have = await get<{ reviewers?: { id?: number }[] }>(t, mrRoute(r)).then((x) => (x.reviewers ?? []).map((u) => Number(u.id)).filter(Boolean));
      await call(t, "PUT", mrRoute(r), { reviewer_ids: [...new Set([...have, ...ids])] });
      return { ok: true, note: `Asked ${who.join(", ")} to review.` };
    }
    case "draft_review": {
      // Draft notes: only their author sees them until they publish them on GitLab, so nothing goes to anybody without them.
      const comments = (p.comments ?? []).filter((c) => c.path && c.body).slice(0, 30);
      const intro = body.slice(0, 4000);
      const refs = (await get<RawMr>(t, mrRoute(r))).diff_refs;
      const notes = `${mrRoute(r)}/draft_notes`;
      const loose: string[] = [];
      for (const c of comments) {
        if (c.line && refs?.head_sha) {
          try {
            await call(t, "POST", notes, { note: c.body.slice(0, 4000), position: { position_type: "text", base_sha: refs.base_sha, start_sha: refs.start_sha, head_sha: refs.head_sha, new_path: c.path, old_path: c.path, new_line: c.line } });
            continue;
          } catch {
            // A line outside the diff is refused: it goes in the body instead, so it still lands.
          }
        }
        loose.push(`**${c.path}${c.line ? `:${c.line}` : ""}**: ${c.body}`);
      }
      const text = [intro, ...loose].filter(Boolean).join("\n\n");
      if (text) await call(t, "POST", notes, { note: text });
      return { ok: true, note: "Saved as a draft review on GitLab. Publish it there when it reads right.", url: `${p.url}` };
    }
  }
  throw new Error("Unknown action.");
}
