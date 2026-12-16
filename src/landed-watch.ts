import type { EventBody } from "./types.js";

/**
 * Watch it land (2026-12-16): Friday used to stop caring the moment a pull request it opened or saw through (shepherd.ts, Ship when
 * green in thread-combine.ts) merged. Merged isn't landed: main runs its own checks on the merge commit, and a deploy may follow.
 * This watches that commit for a while: its check runs, its commit statuses and its GitHub deployments, read with the `gh` the
 * session's machine is signed in with, gently (every couple of minutes, longer when gh doesn't answer), for at most two hours.
 *
 *  - Everything on the merge commit green: the session's pull request is marked Landed (pr.landed, state "landed").
 *  - A check or a deploy on it failed: one quiet card in the session ("main went red after #N: <check>"), whose Fix it starts a
 *    fix turn with the failing log, on a branch of its own, as a pull request.
 *
 * It only reads. It never merges, reverts or pushes to main: what to do about a red main stays the person's, or the fix turn's
 * pull request. The decision (landedNext) is pure; landedWatch carries it out through small deps, so both are tested with a
 * stand-in gh (test/landed-watch.test.ts).
 */

/** How long after the merge main is watched before Friday stops on its own. */
export const LANDED_MAX_MS = 2 * 3_600_000;
/** How often the merge commit is looked at. */
export const LANDED_LOOK_MS = 2 * 60_000;
/** The longest wait between looks when gh doesn't answer. */
export const LANDED_MAX_WAIT_MS = 15 * 60_000;
/** Looks in a row gh couldn't answer before Friday gives up (the machine gone, gh signed out). */
export const LANDED_MAX_MISSES = 6;
/** Checks all green and no deploy yet: how long after the merge a deploy is given to show up before it counts as landed. */
export const DEPLOY_GRACE_MS = 5 * 60_000;
/** Nothing at all reported on the merge commit in this long: main has no checks, and there is nothing to say. */
export const NOTHING_MS = 15 * 60_000;

export type LandedItem = {
  name: string;
  kind: "check" | "deploy";
  state: "pending" | "success" | "failure";
  url?: string;
  /** For a GitHub Actions check: its run and job, so Fix it reads the failing log. */
  runId?: string;
  jobId?: string;
};

export type LandedAction = { kind: "wait" } | { kind: "landed"; count: number } | { kind: "red"; failing: LandedItem[] } | { kind: "stop"; why: "time" | "nothing" | "unread" };

export type LandedJob = {
  sid: string;
  lane: string;
  prUrl: string;
  repo: string;
  number: number;
  mergedAt: number;
  sha?: string;
  base?: string;
  /** When it is next looked at, and how long the last wait was (doubled while gh doesn't answer). */
  next: number;
  wait: number;
  misses: number;
};

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const SHA = /^[0-9a-f]{7,40}$/i;
const ID = /^\d{1,20}$/;

/** owner/name and the number of a GitHub pull request link, or null. */
export function prRef(url: string): { repo: string; number: number } | null {
  const m = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(url);
  if (!m || !REPO.test(m[1]!) || m[1]!.includes("..")) return null;
  return { repo: m[1]!, number: Number(m[2]) };
}

const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
const link = (v: unknown) => (typeof v === "string" && /^https:\/\//.test(v) ? v.slice(0, 500) : undefined);

/**
 * The merge commit's check runs (`gh api repos/R/commits/SHA/check-runs`) as items: the newest run of each name, since a re-run is a
 * new run under the same name. Cancelled, skipped, neutral and stale don't count against main (a cancelled run is most often one a
 * newer push superseded); action_required is waiting on a person, not failed.
 */
export function checkItems(json: unknown): LandedItem[] {
  const runs = rows((json as { check_runs?: unknown } | null)?.check_runs);
  const newest = new Map<string, Record<string, unknown>>();
  for (const r of runs) {
    const name = String(r.name ?? "").slice(0, 120) || "check";
    const had = newest.get(name);
    if (!had || Number(r.id ?? 0) > Number(had.id ?? 0)) newest.set(name, r);
  }
  return [...newest].map(([name, r]) => {
    const done = String(r.status ?? "") === "completed";
    const c = String(r.conclusion ?? "");
    const state: LandedItem["state"] = !done || c === "action_required" ? "pending" : c === "failure" || c === "timed_out" || c === "startup_failure" ? "failure" : "success";
    const url = link(r.html_url) ?? link(r.details_url);
    const ids = /\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/.exec(url ?? "");
    return { name, kind: "check" as const, state, ...(url ? { url } : {}), ...(ids?.[1] ? { runId: ids[1] } : {}), ...(ids?.[2] ? { jobId: ids[2] } : {}) };
  });
}

/** The merge commit's statuses (`gh api repos/R/commits/SHA/status`, the newest per context) as items. */
export function statusItems(json: unknown): LandedItem[] {
  return rows((json as { statuses?: unknown } | null)?.statuses).map((s) => {
    const st = String(s.state ?? "");
    const url = link(s.target_url);
    return { name: String(s.context ?? "").slice(0, 120) || "status", kind: "check" as const, state: st === "success" ? "success" : st === "failure" || st === "error" ? "failure" : "pending", ...(url ? { url } : {}) };
  });
}

/** One deployment's newest status (`…/deployments/ID/statuses?per_page=1`) as an item. */
export function deployItem(env: string, statuses: unknown): LandedItem {
  const s = rows(statuses)[0];
  const st = String(s?.state ?? "pending");
  const url = link(s?.environment_url) ?? link(s?.target_url) ?? link(s?.log_url);
  return { name: env, kind: "deploy", state: st === "success" || st === "inactive" ? "success" : st === "failure" || st === "error" ? "failure" : "pending", ...(url ? { url } : {}) };
}

/** What to do at a look, given what the merge commit reported (null: gh couldn't be read). Pure. */
export function landedNext(job: Pick<LandedJob, "mergedAt" | "misses">, items: LandedItem[] | null, now: number): LandedAction {
  if (items === null) return job.misses + 1 >= LANDED_MAX_MISSES ? { kind: "stop", why: "unread" } : now - job.mergedAt > LANDED_MAX_MS ? { kind: "stop", why: "time" } : { kind: "wait" };
  // A failure is said as soon as it is seen: one card, and the watch ends with it.
  const failing = items.filter((i) => i.state === "failure");
  if (failing.length) return { kind: "red", failing };
  const pending = items.some((i) => i.state === "pending");
  if (!pending && items.length) {
    // Checks green and no deploy yet: a deploy often starts from main a minute or two after its checks; give it that before Landed.
    const deploys = items.some((i) => i.kind === "deploy");
    if (deploys || now - job.mergedAt >= DEPLOY_GRACE_MS) return { kind: "landed", count: items.length };
  }
  if (now - job.mergedAt > LANDED_MAX_MS) return { kind: "stop", why: "time" };
  if (!items.length && now - job.mergedAt > NOTHING_MS) return { kind: "stop", why: "nothing" };
  return { kind: "wait" };
}

/** The red card's line. */
export const redText = (number: number, failing: readonly LandedItem[]) => {
  const first = failing[0]!;
  const what = first.kind === "deploy" ? `the ${first.name} deploy` : first.name;
  return `main went red after #${number}: ${what}${failing.length > 1 ? ` and ${failing.length - 1} more` : ""}`;
};

/** What the agent is told when the person presses Fix it. Never main: a branch of its own and a pull request. */
export function fixText(p: { prUrl: string; number: number; base: string; sha: string; failing: readonly Pick<LandedItem, "name" | "kind" | "url">[]; logs: readonly { name: string; log: string }[] }): string {
  const base = p.base || "main";
  const lines = [
    `${base} went red after #${p.number} (${p.prUrl}) merged, on the merge commit ${p.sha.slice(0, 12)}. What failed there:`,
    ...p.failing.map((f) => `- ${f.kind === "deploy" ? `the ${f.name} deploy` : f.name}${f.url ? ` (${f.url})` : ""}`),
  ];
  for (const l of p.logs) if (l.log.trim()) lines.push("", `The failing log of ${l.name}, its end:`, "```", l.log.trim(), "```");
  lines.push(
    "",
    `Fix it: git fetch origin, then start a new branch off origin/${base}. Find why it failed (gh run view --log-failed, the deploy's own log), fix the cause, and run the same checks here.`,
    `Then push that branch and open a pull request into ${base} with gh pr create. Never push to ${base} and never revert anything on it yourself: the pull request is the fix, and a person merges it.`,
    "Say in a sentence or two what broke and what you changed.",
  );
  return lines.join("\n");
}

/** A failing log cut to its end, where the error is, and to what an instruction can carry. */
export const logTail = (log: string, max = 6000) => (log.length > max ? `…\n${log.slice(-max)}` : log);

export interface LandedDeps {
  /** Where the watches are kept: a Redis hash and a lock, so one server looks at a merge at a time. */
  kv: {
    hgetall(key: string): Promise<Record<string, string>>;
    hset(key: string, field: string, value: string): Promise<unknown>;
    hdel(key: string, field: string): Promise<unknown>;
    set(key: string, value: string, px: "PX", ms: number, nx: "NX"): Promise<unknown>;
    del(key: string): Promise<unknown>;
  };
  prefix: string;
  /** `gh` with these arguments on the session's machine: what it printed, or null when it failed or couldn't run. */
  gh(sid: string, lane: string, args: string[]): Promise<string | null>;
  /** One event into the session, as Friday. */
  say(sid: string, body: EventBody, lane: string): Promise<unknown>;
  now?: () => number;
}

/** gh's JSON, from the first line that starts it: a warning gh printed first (an update notice) isn't the answer. */
const parse = (s: string | null): unknown => {
  if (s === null) return null;
  const at = s.search(/^[[{]/m);
  try {
    return at < 0 ? null : JSON.parse(s.slice(at));
  } catch {
    return null;
  }
};

export type LandedWatch = ReturnType<typeof landedWatch>;

export function landedWatch(d: LandedDeps) {
  const key = `${d.prefix}landed`;
  const now = () => (d.now ? d.now() : Date.now());
  const put = (j: LandedJob) => d.kv.hset(key, j.sid, JSON.stringify(j));
  const drop = (sid: string) => d.kv.hdel(key, sid);

  /** A merged pull request to watch land. False when it isn't a GitHub pull request link. */
  async function start(sid: string, prUrl: string, lane: string): Promise<boolean> {
    const ref = prRef(prUrl);
    if (!ref) return false;
    const at = now();
    // The first look a minute in: GitHub has started main's runs on the merge commit by then.
    await put({ sid, lane, prUrl, repo: ref.repo, number: ref.number, mergedAt: at, next: at + 60_000, wait: LANDED_LOOK_MS, misses: 0 });
    await d.say(sid, { type: "pr.landed", prUrl, state: "watching" }, lane);
    return true;
  }

  /** The merge commit and its base, from the pull request. */
  async function mergeOf(j: LandedJob): Promise<{ sha: string; base: string } | null> {
    const v = parse(await d.gh(j.sid, j.lane, ["pr", "view", String(j.number), "--repo", j.repo, "--json", "mergeCommit,baseRefName,state"])) as { mergeCommit?: { oid?: unknown } | null; baseRefName?: unknown; state?: unknown } | null;
    const sha = String(v?.mergeCommit?.oid ?? "");
    return v && String(v.state ?? "").toUpperCase() === "MERGED" && SHA.test(sha) ? { sha, base: String(v.baseRefName ?? "") } : null;
  }

  /** Everything the merge commit reported: its checks, statuses and deploys. Null when gh couldn't be read at all. */
  async function read(j: LandedJob, sha: string): Promise<LandedItem[] | null> {
    const at = `repos/${j.repo}/commits/${sha}`;
    // Only the fields read, through gh's own --jq: a hundred check runs in full is more than a shell's answer carries.
    const runs = parse(await d.gh(j.sid, j.lane, ["api", `${at}/check-runs?per_page=100`, "--jq", "{check_runs: [.check_runs[] | {id, name, status, conclusion, html_url, details_url}]}"]));
    if (runs === null) return null;
    const statuses = parse(await d.gh(j.sid, j.lane, ["api", `${at}/status`, "--jq", "{statuses: [.statuses[] | {context, state, target_url}]}"]));
    const deployments = rows(parse(await d.gh(j.sid, j.lane, ["api", `repos/${j.repo}/deployments?sha=${sha}&per_page=20`, "--jq", "[.[] | {id, environment, created_at}]"])));
    // The newest deployment of each environment: an older one replaced by a redeploy isn't what's live.
    const newest = new Map<string, Record<string, unknown>>();
    for (const x of deployments) {
      const env = String(x.environment ?? "").slice(0, 60) || "deploy";
      const had = newest.get(env);
      if (!had || String(x.created_at ?? "") > String(had.created_at ?? "")) newest.set(env, x);
    }
    const deploys: LandedItem[] = [];
    for (const [env, x] of [...newest].slice(0, 6)) {
      if (!ID.test(String(x.id ?? ""))) continue;
      deploys.push(deployItem(env, parse(await d.gh(j.sid, j.lane, ["api", `repos/${j.repo}/deployments/${String(x.id)}/statuses?per_page=1`, "--jq", "[.[] | {state, environment_url, target_url, log_url}]"]))));
    }
    return [...checkItems(runs), ...statusItems(statuses), ...deploys];
  }

  /** One look at one merge. What happened, for the tick's report. */
  async function look(j: LandedJob, t: number): Promise<string> {
    let job = j;
    if (!job.sha) {
      const m = await mergeOf(job);
      if (m) job = { ...job, sha: m.sha, base: m.base };
    }
    const items = job.sha ? await read(job, job.sha) : null;
    const act = landedNext(job, items, t);
    switch (act.kind) {
      case "wait": {
        const wait = items === null ? Math.min(LANDED_MAX_WAIT_MS, job.wait * 2) : LANDED_LOOK_MS;
        await put({ ...job, next: t + wait, wait, misses: items === null ? job.misses + 1 : 0 });
        return "wait";
      }
      case "landed":
        await drop(job.sid);
        await d.say(job.sid, { type: "pr.landed", prUrl: job.prUrl, state: "landed", sha: job.sha!, count: act.count }, job.lane);
        return "landed";
      case "red": {
        await drop(job.sid);
        const failing = act.failing.slice(0, 8).map((f) => ({ name: f.name, kind: f.kind, ...(f.url ? { url: f.url } : {}), ...(f.runId ? { runId: f.runId } : {}), ...(f.jobId ? { jobId: f.jobId } : {}) }));
        await d.say(job.sid, { type: "pr.landed", prUrl: job.prUrl, state: "red", sha: job.sha!, ...(job.base ? { base: job.base } : {}), text: redText(job.number, act.failing), failing }, job.lane);
        return "red";
      }
      case "stop":
        // Ended without a verdict: said in the log, so the session no longer shows it watching, and no card.
        await drop(job.sid);
        await d.say(job.sid, { type: "pr.landed", prUrl: job.prUrl, state: "stopped" }, job.lane);
        return `stopped: ${act.why}`;
    }
  }

  let busy = false;
  /** Every watch whose time has come, one at a time. Returns what each came to, by session. */
  async function tick(t = now()): Promise<Record<string, string>> {
    const done: Record<string, string> = {};
    if (busy) return done;
    busy = true;
    try {
      for (const [sid, raw] of Object.entries(await d.kv.hgetall(key).catch(() => ({}) as Record<string, string>))) {
        const j = parse(raw) as LandedJob | null;
        if (!j || typeof j.prUrl !== "string") {
          await drop(sid);
          continue;
        }
        if (j.next > t) continue;
        const lock = `${d.prefix}landed-lock:${sid}`;
        if (!(await d.kv.set(lock, "1", "PX", 5 * 60_000, "NX"))) continue;
        try {
          done[sid] = await look(j, t);
        } catch (err) {
          console.error("[landed]", sid, err);
        } finally {
          await d.kv.del(lock).catch(() => {});
        }
      }
    } finally {
      busy = false;
    }
    return done;
  }

  /** Whether a session's merge is being watched. */
  const watching = async (sid: string) => sid in (await d.kv.hgetall(key).catch(() => ({}) as Record<string, string>));

  /**
   * Fix it, from the red card: the failing logs read with gh (Actions checks only; a deploy's log is the agent's to find) and the
   * instruction the fix turn starts from. Null when the card isn't one that can be fixed.
   */
  async function fixFor(sid: string, red: Extract<EventBody, { type: "pr.landed" }>, lane: string): Promise<string | null> {
    const ref = prRef(red.prUrl);
    if (!ref || red.state !== "red" || !red.sha || !red.failing?.length) return null;
    const logs: { name: string; log: string }[] = [];
    for (const f of red.failing.slice(0, 3)) {
      if (!f.runId || !ID.test(f.runId) || (f.jobId && !ID.test(f.jobId))) continue;
      const log = await d.gh(sid, lane, ["run", "view", f.runId, "--repo", ref.repo, ...(f.jobId ? ["--job", f.jobId] : []), "--log-failed"]);
      if (log) logs.push({ name: f.name, log: logTail(log) });
    }
    return fixText({ prUrl: red.prUrl, number: ref.number, base: red.base ?? "", sha: red.sha, failing: red.failing, logs });
  }

  return { start, tick, watching, fixFor };
}
