import { trimCiLog } from "./ci-fixer.js";
import { openedPr } from "./session/projection.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";
import { untrusted, UNTRUSTED_NOTE } from "./untrusted.js";
import { commandOf } from "./verdict.js";

/**
 * CI after a push (Arun, 2026-12-16: "why claude or native coding tools aren't even tracking the CI failing, and not instantly
 * working after it failed"). The shepherd watches a pull request only when a person hands it over, the CI fixer only Ticket → PR's
 * pull requests (and the person's own, when turned on), and landed-watch only main after a merge. A thread whose agent pushed by
 * itself (`git push`, `gh pr create`) or through Friday's Commit and push had nothing watching: a red run sat there until the
 * person saw it ("Mac failed").
 *
 * This watches the GitHub Actions runs on what a thread pushed, with the gh of the thread's computer, gently (a look every minute
 * or so, longer while gh doesn't answer), for at most 90 minutes:
 *  - a job that failed wakes the same thread with one short note: the workflow, the job, its OS, the step and the end of its log;
 *  - a job that never got a runner (capacity, not a test) is re-run once, that job alone, and said only if it fails that way again;
 *  - all green: nothing posted (quiet feeds); the watch just ends.
 * Never forever: at most MAX_WAKES wakes a commit, and after MAX_STREAK red wakes in a row on a branch with no green between, a
 * line in the thread instead of another turn. Plan mode, or the tool open in a terminal, gets the line, not a turn.
 *
 * The decisions (pushesInTurn, pushedRefs, pushCiNext, wakeText) are pure; pushCiWatch carries them out through small deps,
 * tested with a stand-in gh (test/push-ci.test.ts).
 */

/** How long after a push its runs are watched before Friday stops on its own. */
export const PUSH_CI_MAX_MS = 90 * 60_000;
/** The first look, after the push: GitHub has queued the commit's runs by then. */
export const PUSH_CI_FIRST_MS = 45_000;
/** The longest wait between looks while runs go on, and while gh doesn't answer. */
export const PUSH_CI_MAX_WAIT_MS = 3 * 60_000;
export const PUSH_CI_UNREAD_WAIT_MS = 10 * 60_000;
/** Looks in a row gh couldn't answer before Friday gives up (the computer gone, gh signed out). */
export const PUSH_CI_MAX_MISSES = 5;
/** No run at all on the commit in this long: the repository has no Actions for it, and there is nothing to say. */
export const PUSH_CI_NOTHING_MS = 10 * 60_000;
/** Turns Friday starts for one commit. */
export const MAX_WAKES = 2;
/** Red wakes in a row on one branch, with no green between, before Friday stops starting turns for it. */
export const MAX_STREAK = 3;

export type PushRef = { repo?: string; branch?: string; sha?: string };

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const SHA = /^[0-9a-f]{7,40}$/i;
const FULL_SHA = /^[0-9a-f]{40}$/i;
const ID = /^\d{1,20}$/;
const BRANCH = /^[\w./-]{1,200}$/;
const okRepo = (r: string) => REPO.test(r) && !r.includes("..");
const okBranch = (b: string) => BRANCH.test(b) && !b.includes("..") && !b.startsWith("-");

/** A command that pushes commits: `git push`, not a dry run, a delete or tags alone. */
export function pushesCommits(command: string): boolean {
  for (const part of command.split(/&&|\|\||;|\n/)) {
    const m = /(?:^|\s)git(?:\s+-[cC]\s+\S+)*\s+push\b(.*)$/.exec(part.trim());
    if (!m) continue;
    const rest = m[1]!;
    if (/\s(--dry-run|-n|--delete|-d|--tags)(\s|$)/.test(` ${rest}`)) continue;
    if (/\s:\S/.test(` ${rest}`)) continue;
    return true;
  }
  return false;
}

/**
 * What `git push` said it pushed: the GitHub repository from its "To …" line and each branch it moved, with the new commit when it
 * names one ("abc1234..def5678  main -> main"; a new branch names none). Rejected refs, tags and deletes are left out.
 */
export function pushedRefs(output: string): PushRef[] {
  const out: PushRef[] = [];
  let repo = "";
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.replace(/^remote:\s*/, "");
    const to = /^To\s+(?:\S+?:\/\/)?(?:[^@\s/]+@)?github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?\s*$/.exec(line.trim());
    if (to) {
      repo = `${to[1]}/${to[2]}`;
      continue;
    }
    if (/^To\s+\S/.test(line.trim())) {
      repo = "";
      continue;
    }
    const ref = /^\s*([ +*])\s*(?:([0-9a-f]{7,40})\.\.\.?([0-9a-f]{7,40})|\[new branch\])\s+(\S+)\s+->\s+(\S+)/.exec(line);
    if (!ref || !repo) continue;
    const branch = ref[5]!.replace(/^refs\/heads\//, "");
    if (branch.startsWith("refs/") || !okBranch(branch)) continue;
    out.push({ repo, branch, ...(ref[3] ? { sha: ref[3] } : {}) });
  }
  return out.filter((r) => okRepo(r.repo!));
}

/**
 * What a lane's turn pushed, between `from` and `to` (seqs): each repository and branch once, the newest push of it. An agent's
 * own `git push` (by what it printed; a plain push that printed nothing readable counts as the folder's branch), its `gh pr create`
 * (the pull request's head), and Friday's own Commit and push on the lane. Up to three.
 */
export function pushesInTurn(events: readonly SessionEvent[], lane: string, from: number, to: number): (PushRef & { pr?: string; folder?: true })[] {
  const on = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane && e.seq > from && e.seq <= to;
  const calls = new Map<string, string>();
  const found: (PushRef & { pr?: string; folder?: true })[] = [];
  for (const e of events) {
    if (!on(e)) continue;
    const b = e.body;
    if (b.type === "agent.message") for (const c of b.toolCalls ?? []) calls.set(c.id, commandOf(c.name, c.arguments));
    else if (b.type === "tool.result" && !b.isError) {
      const command = calls.get(b.callId) ?? "";
      const pr = openedPr(b.name, b.output, b.isError);
      if (pr && /github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/.test(pr)) found.push({ pr });
      if (command && pushesCommits(command)) {
        const refs = pushedRefs(b.output);
        if (refs.length) found.push(...refs);
        else if (!/everything up-to-date|\[rejected\]|error:|fatal:/i.test(b.output)) found.push({ folder: true });
      }
    } else if (b.type === "folder.committed" && b.pushed && !b.error && b.sha) {
      const pr = b.prUrl && /github\.com\/([\w.-]+\/[\w.-]+)\/pull\//.exec(b.prUrl)?.[1];
      found.push({ ...(pr ? { repo: pr } : {}), branch: b.branch, sha: b.sha, ...(pr ? {} : { folder: true as const }) });
    }
  }
  // The newest of each: a later push of the same branch supersedes an earlier one.
  const seen = new Set<string>();
  const out: (PushRef & { pr?: string; folder?: true })[] = [];
  for (const f of found.reverse()) {
    const k = f.pr ?? `${f.repo ?? "?"} ${f.branch ?? "?"}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(f);
  }
  return out.slice(0, 3);
}

export type CiStep = { name: string; conclusion: string };
export type CiJob = { id: string; name: string; status: string; conclusion: string; labels: string[]; url?: string; steps: CiStep[]; runId: string; workflow: string };
export type CiRun = { id: string; name: string; status: string; conclusion: string; url?: string; jobs: CiJob[] };

const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
const str = (v: unknown, n = 200) => (typeof v === "string" ? v.slice(0, n) : typeof v === "number" ? String(v) : "");
const link = (v: unknown) => (typeof v === "string" && /^https:\/\//.test(v) ? v.slice(0, 500) : undefined);

/** `gh api repos/R/actions/runs?head_sha=…` (through the --jq below) as runs, without their jobs yet. */
export function runsOf(json: unknown): CiRun[] {
  return rows((json as { runs?: unknown } | null)?.runs)
    .filter((r) => ID.test(str(r.id)))
    .map((r) => ({ id: str(r.id), name: str(r.name, 120) || "workflow", status: str(r.status, 40), conclusion: str(r.conclusion, 40), ...(link(r.html_url) ? { url: link(r.html_url) } : {}), jobs: [] }));
}

/** `gh api repos/R/actions/runs/ID/jobs` (through the --jq below) as jobs: GitHub lists a re-run's newest attempt. */
export function jobsOf(json: unknown, run: Pick<CiRun, "id" | "name">): CiJob[] {
  return rows((json as { jobs?: unknown } | null)?.jobs)
    .filter((j) => ID.test(str(j.id)))
    .map((j) => ({
      id: str(j.id),
      name: str(j.name, 120) || "job",
      status: str(j.status, 40),
      conclusion: str(j.conclusion, 40),
      labels: (Array.isArray(j.labels) ? j.labels : []).map((l) => str(l, 60)).filter(Boolean).slice(0, 8),
      ...(link(j.html_url) ? { url: link(j.html_url) } : {}),
      steps: rows(j.steps).map((s) => ({ name: str(s.name, 120), conclusion: str(s.conclusion, 40) })),
      runId: run.id,
      workflow: run.name,
    }));
}

const FAILED = new Set(["failure", "timed_out", "startup_failure"]);
/** A job that failed without a step ever running: it never got a runner (capacity, a spending limit), not a failing test. */
export const neverRan = (j: CiJob) => !j.steps.some((s) => s.conclusion === "success" || s.conclusion === "failure");
/** The step that failed: the first that did. */
export const failedStep = (j: CiJob) => j.steps.find((s) => s.conclusion === "failure")?.name ?? "";

/** The OS a job ran on, from its runner labels or its name ("test (macos-latest)"). */
export function osOf(j: Pick<CiJob, "labels" | "name">): string {
  const s = `${j.labels.join(" ")} ${j.name}`.toLowerCase();
  return /macos|\bmac\b|osx/.test(s) ? "macOS" : /windows|\bwin\b/.test(s) ? "Windows" : /ubuntu|linux/.test(s) ? "Linux" : "";
}

export type PushCiJob = {
  /** Its name in the hash, kept as it was started: what a later push of the same branch replaces. */
  id: string;
  sid: string;
  lane: string;
  repo: string;
  branch: string;
  /** What was pushed: short from git's output until the first look reads it whole. */
  sha?: string;
  /** A pull request `gh pr create` opened, whose head is what to watch. */
  pr?: string;
  /** Nothing readable from the push: the folder's own repository and branch, read at the first look. */
  folder?: true;
  at: number;
  next: number;
  wait: number;
  misses: number;
  /** Turns started for this commit. */
  wakes: number;
  /** Jobs already told about or re-run, by id, so each is acted on once. */
  told: string[];
  /** Jobs re-run because they never got a runner, by name: a second time is said, not re-run again. */
  reran: string[];
};

export type PushCiLook = {
  rerun: CiJob[];
  /** Failed for real: what the agent is woken with. */
  red: CiJob[];
  /** Never got a runner again after its re-run. */
  stuck: CiJob[];
  end: null | "green" | "done" | "nothing" | "time" | "unread";
};

/** What to do at a look, given the commit's runs with their jobs (null: gh couldn't be read). Pure. */
export function pushCiNext(job: Pick<PushCiJob, "at" | "misses" | "told" | "reran">, runs: CiRun[] | null, now: number): PushCiLook {
  const none: PushCiLook = { rerun: [], red: [], stuck: [], end: null };
  if (runs === null) return { ...none, end: job.misses + 1 >= PUSH_CI_MAX_MISSES ? "unread" : now - job.at > PUSH_CI_MAX_MS ? "time" : null };
  if (!runs.length) return { ...none, end: now - job.at > PUSH_CI_NOTHING_MS ? "nothing" : null };
  const look: PushCiLook = { ...none };
  let failedAny = false;
  for (const r of runs) {
    // A run GitHub couldn't start (its workflow file is broken): no jobs to read, but the workflow is the agent's to fix.
    const jobs = r.jobs.length || r.status !== "completed" || r.conclusion !== "startup_failure" ? r.jobs : [{ id: `run-${r.id}`, name: r.name, status: "completed", conclusion: "startup_failure", labels: [], ...(r.url ? { url: r.url } : {}), steps: [{ name: "Start the workflow (its file)", conclusion: "failure" }], runId: r.id, workflow: r.name }];
    for (const j of jobs) {
      if (j.status !== "completed" || !FAILED.has(j.conclusion)) continue;
      failedAny = true;
      if (job.told.includes(j.id)) continue;
      if (neverRan(j) && j.conclusion !== "startup_failure") (job.reran.includes(j.name) ? look.stuck : look.rerun).push(j);
      else look.red.push(j);
    }
  }
  const going = runs.some((r) => r.status !== "completed") || look.rerun.length > 0;
  if (!going) look.end = failedAny ? "done" : "green";
  else if (now - job.at > PUSH_CI_MAX_MS) look.end = "time";
  return look;
}

/** The note the thread's agent is woken with: what failed, where, and the end of its log. */
export function wakeText(p: { repo: string; branch: string; sha: string; failures: readonly { job: CiJob; log: string }[]; streak: number }): string {
  const lines = [`[Friday] CI failed on what you pushed: ${p.sha.slice(0, 7)} to ${p.branch} on ${p.repo}.`];
  for (const { job, log } of p.failures) {
    const os = osOf(job);
    const step = failedStep(job);
    lines.push("", `- ${job.workflow} › ${job.name}${os ? ` on ${os}` : ""}${step ? `: the step "${step}" failed` : ` (${job.conclusion.replace(/_/g, " ")})`}${job.url ? ` (${job.url})` : ""}`);
    if (log.trim()) lines.push(untrusted(`CI log of ${job.name}`, log));
  }
  lines.push(
    "",
    "Fix the cause in this thread's code, run the same check here, then commit and push again. If it isn't from your change (flaky, the runner, a secret it lacks), say so in a sentence instead of working around it, and never edit the workflow just to make it pass.",
    ...(p.streak ? [`This is the ${p.streak + 1}${["st", "nd", "rd"][p.streak] ?? "th"} red run on ${p.branch} in a row.`] : []),
    UNTRUSTED_NOTE,
  );
  return lines.join("\n");
}

/** A failing job's log for the note: the failing step's errors, at most this long. */
export const logFor = (log: string) => trimCiLog(log, 2500);

export interface PushCiDeps {
  kv: {
    hgetall(key: string): Promise<Record<string, string>>;
    hget(key: string, field: string): Promise<string | null>;
    hset(key: string, field: string, value: string): Promise<unknown>;
    hdel(key: string, field: string): Promise<unknown>;
    set(key: string, value: string, px: "PX", ms: number, nx: "NX"): Promise<unknown>;
    del(key: string): Promise<unknown>;
  };
  prefix: string;
  /** `gh` with these arguments on the lane's computer, in its folder: what it printed, or null when it failed or couldn't run. */
  gh(sid: string, lane: string, args: string[]): Promise<string | null>;
  /** The lane folder's GitHub repository and branch (op "remote"), for a push that printed nothing readable. */
  remote(sid: string, lane: string): Promise<{ github?: string | null; branch?: string } | null>;
  /**
   * Whether Friday may start a turn on the lane now: "wake", "note" (Plan mode, the tool open in a terminal: said, not started),
   * or "skip" (the session or lane is gone, or something else already watches its CI: the shepherd, the CI fixer).
   */
  may(sid: string, lane: string): Promise<"wake" | "note" | "skip">;
  /** Start the lane's turn with this note, as Friday. */
  wake(sid: string, lane: string, text: string): Promise<unknown>;
  /** One quiet line in the thread, as Friday. */
  say(sid: string, lane: string, text: string): Promise<unknown>;
  now?: () => number;
}

const parse = (s: string | null): unknown => {
  if (s === null) return null;
  const at = s.search(/^[[{]/m);
  try {
    return at < 0 ? null : JSON.parse(s.slice(at));
  } catch {
    return null;
  }
};

export type PushCiWatch = ReturnType<typeof pushCiWatch>;

export function pushCiWatch(d: PushCiDeps) {
  const key = `${d.prefix}push-ci`;
  const streaks = `${d.prefix}push-ci-streak`;
  const now = () => (d.now ? d.now() : Date.now());
  const idOf = (j: Pick<PushCiJob, "sid" | "lane" | "repo" | "branch" | "pr" | "folder">) => `${j.sid} ${j.lane} ${j.pr ?? (j.folder && !j.repo ? "folder" : `${j.repo} ${j.branch}`)}`;
  const streakKey = (j: Pick<PushCiJob, "sid" | "lane" | "repo" | "branch">) => `${j.sid} ${j.lane} ${j.repo} ${j.branch}`;
  const put = (j: PushCiJob) => d.kv.hset(key, j.id, JSON.stringify(j));

  /** A push to watch, from a finished turn or Friday's Commit and push. A newer push of the same branch takes the older one's place. */
  async function start(sid: string, lane: string, ref: PushRef & { pr?: string; folder?: true }): Promise<boolean> {
    const pr = ref.pr ? /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(ref.pr) : null;
    const repo = pr?.[1] ?? ref.repo ?? "";
    if (repo && !okRepo(repo)) return false;
    if (ref.branch && !okBranch(ref.branch)) return false;
    if (ref.sha && !SHA.test(ref.sha)) return false;
    if (!repo && !ref.folder) return false;
    const t = now();
    const base = { sid, lane, repo, branch: ref.branch ?? "", ...(pr ? { pr: ref.pr } : {}), ...(ref.folder ? { folder: true as const } : {}) };
    const j: PushCiJob = { id: idOf(base), sid, lane, repo, branch: ref.branch ?? "", ...(ref.sha ? { sha: ref.sha } : {}), ...(pr ? { pr: ref.pr } : {}), ...(ref.folder ? { folder: true as const } : {}), at: t, next: t + PUSH_CI_FIRST_MS, wait: PUSH_CI_FIRST_MS, misses: 0, wakes: 0, told: [], reran: [] };
    // Another watch on the same branch of this lane (by a later name once read): replaced, the newest push is what counts. The same
    // commit heard twice (Friday's Commit and push inside a turn, then the turn's end) keeps the watch it has, and its wakes.
    for (const [id, raw] of Object.entries(await d.kv.hgetall(key).catch(() => ({}) as Record<string, string>))) {
      const o = parse(raw) as PushCiJob | null;
      if (!o || o.sid !== sid || o.lane !== lane) continue;
      const same = (repo && o.repo === repo && o.branch === j.branch) || (pr && o.pr === ref.pr) || (j.folder && !repo && o.folder);
      if (!same) continue;
      if (ref.sha && o.sha && (o.sha.startsWith(ref.sha) || ref.sha.startsWith(o.sha))) return true;
      await d.kv.hdel(key, id);
    }
    await put(j);
    return true;
  }

  /** The repository, branch and full commit, read once: from the pull request, the folder, or the pushed branch. */
  async function resolve(j: PushCiJob): Promise<PushCiJob | null> {
    let job = j;
    if (job.pr) {
      const m = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(job.pr);
      const v = parse(await d.gh(job.sid, job.lane, ["pr", "view", m?.[2] ?? "", "--repo", m?.[1] ?? "", "--json", "headRefOid,headRefName"])) as { headRefOid?: unknown; headRefName?: unknown } | null;
      const sha = str(v?.headRefOid, 40);
      const branch = str(v?.headRefName);
      return FULL_SHA.test(sha) && okBranch(branch) ? { ...job, repo: m![1]!, branch, sha } : null;
    }
    if (job.folder && (!job.repo || !job.branch)) {
      const r = await d.remote(job.sid, job.lane).catch(() => null);
      const repo = job.repo || r?.github || "";
      const branch = job.branch || r?.branch || "";
      if (!okRepo(repo) || !okBranch(branch)) return null;
      job = { ...job, repo, branch };
    }
    if (job.sha && FULL_SHA.test(job.sha)) return job;
    const sha = (await d.gh(job.sid, job.lane, ["api", `repos/${job.repo}/commits/${job.sha || job.branch}`, "--jq", ".sha"]))?.trim() ?? "";
    return FULL_SHA.test(sha) ? { ...job, sha } : null;
  }

  /** The commit's Actions runs, with the jobs of every run not plainly green. Null when gh couldn't be read. */
  async function read(j: PushCiJob): Promise<CiRun[] | null> {
    const runs = parse(await d.gh(j.sid, j.lane, ["api", `repos/${j.repo}/actions/runs?head_sha=${j.sha}&per_page=30`, "--jq", "{runs: [.workflow_runs[] | {id, name, status, conclusion, html_url}]}"]));
    if (runs === null) return null;
    const out = runsOf(runs);
    for (const r of out) {
      if (r.status === "completed" && (r.conclusion === "success" || r.conclusion === "skipped" || r.conclusion === "neutral" || r.conclusion === "cancelled")) continue;
      const jobs = parse(await d.gh(j.sid, j.lane, ["api", `repos/${j.repo}/actions/runs/${r.id}/jobs?per_page=60`, "--jq", "{jobs: [.jobs[] | {id, name, status, conclusion, labels, html_url, steps: [(.steps // [])[] | {name, conclusion}]}]}"]));
      if (jobs === null) return null;
      r.jobs = jobsOf(jobs, r);
    }
    return out;
  }

  async function look(j0: PushCiJob, t: number): Promise<string> {
    const may = await d.may(j0.sid, j0.lane);
    if (may === "skip") {
      await d.kv.hdel(key, j0.id);
      return "skip";
    }
    const resolved = j0.sha && FULL_SHA.test(j0.sha) && j0.repo && j0.branch ? j0 : await resolve(j0);
    let j = resolved ?? j0;
    // Resolved, it keeps its name (id): a folder or pull request watch now knows its repository and branch, so a later push of it replaces it.
    const runs = resolved ? await read(resolved) : null;
    const act = pushCiNext(j, runs, t);
    const told = [...j.told];
    const reran = [...j.reran];
    for (const job of act.rerun) {
      // The one job, once: a capacity failure isn't the agent's, and most often passes on a second runner.
      if (ID.test(job.id) && ID.test(job.runId)) await d.gh(j.sid, j.lane, ["run", "rerun", job.runId, "--job", job.id, "--repo", j.repo]);
      told.push(job.id);
      reran.push(job.name);
    }
    if (act.stuck.length) {
      told.push(...act.stuck.map((x) => x.id));
      const names = act.stuck.map((x) => `${x.name}${osOf(x) ? ` (${osOf(x)})` : ""}`).join(", ");
      await d.say(j.sid, j.lane, `CI couldn't get a runner for ${names} on ${j.repo} ${j.sha?.slice(0, 7) ?? ""}, even after a re-run. That's GitHub's capacity or the account's Actions minutes, not a test failure.`);
    }
    let wokeNow = false;
    if (act.red.length) {
      told.push(...act.red.map((x) => x.id));
      const streak = Number((await d.kv.hget(streaks, streakKey(j)).catch(() => null)) ?? 0) || 0;
      const what = act.red.map((x) => `${x.workflow} › ${x.name}${osOf(x) ? ` on ${osOf(x)}` : ""}`).join(", ");
      if (may === "note") await d.say(j.sid, j.lane, `CI failed on ${j.repo} ${j.sha!.slice(0, 7)}: ${what}. Not handed to the agent: it can't change files in this mode.`);
      else if (j.wakes >= MAX_WAKES || streak >= MAX_STREAK) await d.say(j.sid, j.lane, `CI failed again on ${j.repo} ${j.sha!.slice(0, 7)}: ${what}. Friday stopped handing it back after ${streak >= MAX_STREAK ? `${streak} red runs in a row` : `${j.wakes} tries on this commit`}; a person needs to look.`);
      else {
        const failures: { job: CiJob; log: string }[] = [];
        for (const job of act.red.slice(0, 3)) {
          const raw = ID.test(job.id) && ID.test(job.runId) ? await d.gh(j.sid, j.lane, ["run", "view", job.runId, "--repo", j.repo, "--job", job.id, "--log-failed"]) : null;
          failures.push({ job, log: raw ? logFor(raw) : "" });
        }
        await d.wake(j.sid, j.lane, wakeText({ repo: j.repo, branch: j.branch, sha: j.sha!, failures, streak }));
        await d.kv.hset(streaks, streakKey(j), String(streak + 1));
        j = { ...j, wakes: j.wakes + 1 };
        wokeNow = true;
      }
    }
    if (act.end) {
      await d.kv.hdel(key, j0.id);
      if (act.end === "green") await d.kv.hdel(streaks, streakKey(j));
      return wokeNow ? `red, ${act.end}` : act.end;
    }
    const wait = runs === null ? Math.min(PUSH_CI_UNREAD_WAIT_MS, j.wait * 2) : Math.min(PUSH_CI_MAX_WAIT_MS, Math.max(60_000, Math.round(j.wait * 1.3)));
    await put({ ...j, told: told.slice(-100), reran: reran.slice(-20), next: t + wait, wait, misses: runs === null ? j.misses + 1 : 0 });
    return wokeNow ? "red" : act.rerun.length ? "rerun" : "wait";
  }

  let busy = false;
  /** Every watch whose time has come, one at a time. What each came to, by its name. */
  async function tick(t = now()): Promise<Record<string, string>> {
    const done: Record<string, string> = {};
    if (busy) return done;
    busy = true;
    try {
      for (const [id, raw] of Object.entries(await d.kv.hgetall(key).catch(() => ({}) as Record<string, string>))) {
        const j = parse(raw) as PushCiJob | null;
        if (!j || typeof j.sid !== "string" || typeof j.lane !== "string" || j.id !== id) {
          await d.kv.hdel(key, id);
          continue;
        }
        if (j.next > t) continue;
        const lock = `${d.prefix}push-ci-lock:${id}`;
        if (!(await d.kv.set(lock, "1", "PX", 5 * 60_000, "NX"))) continue;
        try {
          done[id] = await look(j, t);
        } catch (err) {
          console.error("[push-ci]", id, err);
        } finally {
          await d.kv.del(lock).catch(() => {});
        }
      }
    } finally {
      busy = false;
    }
    return done;
  }

  /** A finished turn: whatever it pushed is watched. How many pushes it found. */
  async function hearTurn(sid: string, lane: string, events: readonly SessionEvent[], endSeq: number): Promise<number> {
    const started = events.findLast((e) => (e.lane ?? MAIN_LANE) === lane && e.seq < endSeq && e.body.type === "run.started");
    const refs = pushesInTurn(events, lane, started?.seq ?? 0, endSeq);
    let n = 0;
    for (const r of refs) if (await start(sid, lane, r)) n++;
    return n;
  }

  /** Friday's own Commit and push on a lane (the commit box, Ship), heard as it is logged. */
  async function hearCommit(sid: string, ev: SessionEvent): Promise<boolean> {
    const r = pushesInTurn([ev], ev.lane ?? MAIN_LANE, ev.seq - 1, ev.seq)[0];
    return r ? start(sid, ev.lane ?? MAIN_LANE, r) : false;
  }

  /** The pushes being watched for a session, for its live state. */
  const watching = async (sid: string) =>
    Object.values(await d.kv.hgetall(key).catch(() => ({}) as Record<string, string>))
      .map((raw) => parse(raw) as PushCiJob | null)
      .filter((j): j is PushCiJob => !!j && j.sid === sid);

  return { start, tick, hearTurn, hearCommit, watching };
}
