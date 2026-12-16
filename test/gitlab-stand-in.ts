import http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A GitLab that answers the REST API v4 calls Friday's GitLab driver makes (src/forge/gitlab.ts), as far as the merge request panel
 * asks, with state a test can change and every call recorded. Demo data only; nothing here is a real host or token. Shared by
 * test/gitlab.test.ts and e2e/local-gitlab-mr.spec.ts, as the stand-in GitHub of test/pr-panel.test.ts is for its own.
 */

export const PROJECT = "acme/platform/app";
export const HOST = "gitlab.example.test";
// Split so that nothing shaped like a real key sits in the file (the open-source export refuses those).
export const TOKEN = ["glpat", "stand-in-not-a-real-token"].join("-");
const HOUR = 3_600_000;
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();

export interface Job {
  id: number;
  name: string;
  stage: string;
  status: "success" | "failed" | "running" | "pending" | "canceled" | "skipped" | "manual";
  allow_failure?: boolean;
}
export interface Note {
  id: number;
  who: string;
  body: string;
  resolvable?: boolean;
  resolved?: boolean;
  path?: string;
  line?: number;
  system?: boolean;
}
export interface Disc {
  id: string;
  individual?: boolean;
  notes: Note[];
}
export interface Gl {
  state: "opened" | "closed" | "merged";
  draft: boolean;
  title: string;
  sha: string;
  detailed: string;
  conflicts: boolean;
  mwps: boolean;
  squash: boolean;
  jobs: Job[];
  pipelineStatus: string;
  discussions: Disc[];
  approvedBy: string[];
  approvalsRequired: number;
  members: Record<string, number>;
  branchExists: boolean;
  project: { merge_method: string; squash_option: string; only_allow_merge_if_pipeline_succeeds: boolean; remove_source_branch_after_merge: boolean };
  reviewers: string[];
  files: { path: string; diff: string; new_file?: boolean }[];
  commitsCount: number;
  /** MR numbers that exist: 7 is the one the tests open; created ones are added. */
  created: { iid: number; source: string; target: string; title: string }[];
  /** Fails the next merge with this status and message. */
  mergeFails: { status: number; message: string } | null;
  /** Answers every call with this status (a login GitLab doesn't accept, the rate limit). */
  all: number | null;
  mergedAt: string | null;
  /** The number the first merge request opened through the API gets (the tests read !7). */
  createAs: number;
}

export const DIFF = ["@@ -9,7 +9,9 @@ export function readPreferences() {", "   return getPreferences(KEYS);", " }", " ", "-export function savePreferences() {", "-  return KEYS;", "+export function updatePreferences() {", "+  // Receipts can be switched off; the invoice email cannot.", "+  return savePreferences(KEYS);", " }"].join("\n");
export const TRACE = [...Array.from({ length: 50 }, (_, i) => `\u001b[0Ksection_start:1700000000:step_${i}\r\u001b[0K\u001b[36;1mrunning step ${i + 1}\u001b[0;m`), "AssertionError: expected 3 receipts, got 2", "ERROR: Job failed: exit code 1", "Cleaning up project directory and file based variables"].join("\n");

export const fresh = (): Gl => ({
  state: "opened",
  draft: false,
  title: "Let people turn off receipt emails",
  sha: "a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0",
  detailed: "mergeable",
  conflicts: false,
  mwps: false,
  squash: false,
  jobs: [
    { id: 501, name: "build", stage: "build", status: "success" },
    { id: 502, name: "lint", stage: "test", status: "success" },
    { id: 503, name: "e2e", stage: "test", status: "success", allow_failure: true },
  ],
  pipelineStatus: "success",
  discussions: [],
  approvedBy: ["kit-dev"],
  approvalsRequired: 1,
  members: { "maya-dev": 30, "kit-dev": 40, ada: 50, drive_by: 10 },
  branchExists: true,
  project: { merge_method: "merge", squash_option: "default_off", only_allow_merge_if_pipeline_succeeds: true, remove_source_branch_after_merge: false },
  reviewers: [],
  files: [
    { path: "src/api/preferences.ts", diff: DIFF },
    { path: "src/mail/receipt.ts", diff: DIFF, new_file: true },
  ],
  commitsCount: 3,
  created: [],
  mergeFails: null,
  all: null,
  mergedAt: null,
  createAs: 8,
});

export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Record<string, unknown> | null;
  token: string;
}

export async function standInGitlab(init: Partial<Gl> = {}): Promise<{ api: string; g: Gl; calls: Call[]; close: () => Promise<void>; reset: (over?: Partial<Gl>) => void }> {
  const g: Gl = { ...fresh(), ...init };
  const calls: Call[] = [];
  const reset = (over: Partial<Gl> = {}) => {
    Object.assign(g, fresh(), over);
    calls.length = 0;
  };
  const MR = 7;
  const mrJson = () => {
    const head = { id: 900, status: g.pipelineStatus, web_url: `https://${HOST}/${PROJECT}/-/pipelines/900` };
    return {
      id: 1007,
      iid: MR,
      title: g.title,
      description: "Adds a switch in notification settings.\n\nCloses #17.",
      state: g.state,
      draft: g.draft || /^draft:/i.test(g.title),
      source_branch: "friday/receipts",
      target_branch: "main",
      sha: g.sha,
      merge_commit_sha: g.state === "merged" ? "ffeeddccbbaa00112233445566778899aabbccdd" : null,
      squash_commit_sha: null,
      merged_at: g.mergedAt,
      closed_at: g.state === "closed" ? iso(HOUR) : null,
      created_at: iso(20 * HOUR),
      updated_at: iso(HOUR),
      author: { username: "ada", name: "Ada Lovelace" },
      merged_by: g.state === "merged" ? { username: "ada", name: "Ada Lovelace" } : null,
      merge_user: g.mwps ? { username: "ada" } : null,
      labels: [{ name: "frontend", color: "#1d76db" }],
      assignees: [],
      reviewers: g.reviewers.map((u) => ({ id: 10 + g.reviewers.indexOf(u), username: u, name: u })),
      detailed_merge_status: g.detailed,
      has_conflicts: g.conflicts,
      merge_when_pipeline_succeeds: g.mwps,
      user_notes_count: g.discussions.length,
      changes_count: String(g.files.length),
      head_pipeline: g.jobs.length || g.pipelineStatus ? head : null,
      source_project_id: 42,
      target_project_id: 42,
      diff_refs: { base_sha: "b".repeat(40), start_sha: "c".repeat(40), head_sha: g.sha },
      web_url: `https://${HOST}/${PROJECT}/-/merge_requests/${MR}`,
      squash: g.squash,
      force_remove_source_branch: false,
    };
  };
  const discJson = () =>
    g.discussions.map((d) => ({
      id: d.id,
      individual_note: !!d.individual,
      notes: d.notes.map((n) => ({
        id: n.id,
        type: n.path ? "DiffNote" : "DiscussionNote",
        body: n.body,
        author: { username: n.who },
        created_at: iso(HOUR),
        system: !!n.system,
        resolvable: !!n.resolvable,
        resolved: !!n.resolved,
        position: n.path ? { new_path: n.path, old_path: n.path, new_line: n.line ?? 1 } : null,
      })),
    }));

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const u = new URL(req.url ?? "/", "http://x");
      const method = req.method ?? "GET";
      const path = decodeURIComponent(u.pathname).replace(/^\/api\/v4/, "");
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      calls.push({ method, path, query: u.searchParams, body, token: String(req.headers["private-token"] ?? "") });
      const send = (j: unknown, status = 200, headers: Record<string, string> = {}) => (res.writeHead(status, { "Content-Type": "application/json", ...headers }), res.end(status === 204 ? "" : JSON.stringify(j)));
      const text = (t: string) => (res.writeHead(200, { "Content-Type": "text/plain" }), res.end(t));
      if (g.all) return send({ message: g.all === 401 ? "401 Unauthorized" : "Retry later" }, g.all);
      if (req.headers["private-token"] !== TOKEN) return send({ message: "401 Unauthorized" }, 401);
      const P = `/projects/${PROJECT}`;
      if (path === "/user") return send({ username: "ada", name: "Ada Lovelace", avatar_url: "" });
      if (path === P && method === "GET") return send({ id: 42, path_with_namespace: PROJECT, default_branch: "main", ...g.project });
      if (path === `${P}/members/all`) return send(Object.entries(g.members).map(([username, access_level]) => ({ username, access_level })));
      if (path === `${P}/merge_requests` && method === "POST") {
        const iid = g.createAs + g.created.length;
        g.created.push({ iid, source: String(body?.source_branch), target: String(body?.target_branch), title: String(body?.title) });
        if (String(body?.source_branch).startsWith("dup-")) return send({ message: ["Another open merge request already exists for this source branch: !7"] }, 409);
        return send({ iid, web_url: `https://${HOST}/${PROJECT}/-/merge_requests/${iid}` }, 201);
      }
      if (path === `${P}/merge_requests` && method === "GET") return send(String(u.searchParams.get("source_branch")).startsWith("dup-") ? [{ iid: MR, web_url: `https://${HOST}/${PROJECT}/-/merge_requests/${MR}` }] : []);
      const m = new RegExp(`^${P}/merge_requests/${MR}(/.*)?$`).exec(path);
      if (m) {
        const sub = m[1] ?? "";
        if (sub === "" && method === "GET") return send(mrJson());
        if (sub === "" && method === "PUT") {
          if (body?.title !== undefined) g.title = String(body.title), (g.draft = /^draft:/i.test(g.title));
          if (body?.state_event === "close") g.state = "closed";
          if (body?.state_event === "reopen") g.state = "opened";
          if (Array.isArray(body?.reviewer_ids)) g.reviewers = (body!.reviewer_ids as number[]).map((id) => (id === 77 ? "juno-dev" : `user${id}`));
          return send(mrJson());
        }
        if (sub === "/merge" && method === "PUT") {
          if (g.mergeFails) return send({ message: g.mergeFails.message }, g.mergeFails.status);
          if (body?.sha && body.sha !== g.sha) return send({ message: "SHA does not match HEAD of source branch: " + g.sha }, 409);
          if (body?.merge_when_pipeline_succeeds && g.pipelineStatus !== "success") return (g.mwps = true), (g.squash = !!body.squash), send(mrJson());
          g.state = "merged";
          g.mergedAt = iso(0);
          return send(mrJson());
        }
        if (sub === "/cancel_merge_when_pipeline_succeeds") return (g.mwps = false), send(mrJson());
        if (sub === "/approve") return g.approvedBy.push("ada"), send({});
        if (sub === "/rebase") return send({ rebase_in_progress: true }, 202);
        if (sub === "/approvals") return send({ approved: g.approvedBy.length >= g.approvalsRequired, approvals_required: g.approvalsRequired, approvals_left: Math.max(0, g.approvalsRequired - g.approvedBy.length), approved_by: g.approvedBy.map((username) => ({ user: { username, name: username } })) });
        if (sub === "/pipelines") return send([{ id: 900, status: g.pipelineStatus }]);
        if (sub === "/closes_issues") return send([{ iid: 17, web_url: `https://${HOST}/${PROJECT}/-/issues/17` }]);
        if (sub === "/commits") return send(Array.from({ length: g.commitsCount }, (_, i) => ({ id: `${String(g.commitsCount - i).repeat(7)}aaaa`, title: `Commit number ${g.commitsCount - i}`, message: `Commit number ${g.commitsCount - i}\n\nBody ${i}`, author_name: "Ada Lovelace", committed_date: iso(i * HOUR) })));
        if (sub === "/diffs") return send(g.files.map((f) => ({ old_path: f.path, new_path: f.path, new_file: !!f.new_file, renamed_file: false, deleted_file: false, diff: f.diff })));
        if (sub === "/discussions" && method === "GET") return send(discJson());
        if (sub === "/discussions" && method === "POST") {
          g.discussions.push({ id: `disc${g.discussions.length + 1}0000`, notes: [{ id: 3000 + g.discussions.length, who: "ada", body: String(body?.body), resolvable: true }] });
          return send({}, 201);
        }
        if (sub === "/notes" && method === "POST") {
          g.discussions.push({ id: `note${g.discussions.length + 1}0000`, individual: true, notes: [{ id: 4000 + g.discussions.length, who: "ada", body: String(body?.body) }] });
          return send({}, 201);
        }
        if (sub === "/draft_notes" && method === "POST") return send({ id: 1 }, 201);
        const d = /^\/discussions\/([\w-]+)(\/notes)?$/.exec(sub);
        if (d) {
          const disc = g.discussions.find((x) => x.id === d[1]);
          if (!disc) return send({ message: "404 Not found" }, 404);
          if (d[2] && method === "POST") return disc.notes.push({ id: 5000 + disc.notes.length, who: "ada", body: String(body?.body) }), send({}, 201);
          if (method === "PUT") return disc.notes.forEach((n) => n.resolvable && (n.resolved = body?.resolved === true)), send({});
        }
      }
      let j: RegExpExecArray | null;
      if ((j = new RegExp(`^${P}/pipelines/900/jobs$`).exec(path))) return send(g.jobs.map((x) => ({ ...x, web_url: `https://${HOST}/${PROJECT}/-/jobs/${x.id}`, started_at: iso(HOUR), finished_at: x.status === "running" || x.status === "pending" ? null : iso(HOUR - 95_000) })));
      if ((j = new RegExp(`^${P}/pipelines/900/retry$`).exec(path))) return g.jobs.forEach((x) => x.status === "failed" && (x.status = "running")), (g.pipelineStatus = "running"), send({});
      if ((j = new RegExp(`^${P}/jobs/(\\d+)/trace$`).exec(path))) return text(TRACE);
      if ((j = new RegExp(`^${P}/jobs/(\\d+)/retry$`).exec(path))) return (g.jobs.find((x) => x.id === Number(j![1]))!.status = "running"), (g.pipelineStatus = "running"), send({});
      if ((j = new RegExp(`^${P}/repository/branches/(.+)$`).exec(path))) {
        if (method === "DELETE") return (g.branchExists = false), send({}, 204);
        return g.branchExists ? send({ name: j[1] }) : send({ message: "404 Branch Not Found" }, 404);
      }
      if (path === `${P}/repository/branches` && method === "POST") return send({ name: body?.branch }, 201);
      if ((j = new RegExp(`^${P}/repository/commits/(\\w+)/revert$`).exec(path))) return send({ id: "rev1" }, 201);
      if (path === "/users") return send(u.searchParams.get("username") === "juno-dev" ? [{ id: 77, username: "juno-dev" }] : []);
      return send({ message: "404 Not found" }, 404);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  server.unref();
  return { api: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4`, g, calls, reset, close: () => new Promise<void>((r) => server.close(() => r())) };
}
