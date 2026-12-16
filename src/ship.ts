/**
 * Ship (Arun, 2026-12-11: "a very simple and straight forward pipe line … when we have multiple agents in a session or just one …
 * so easy to ship and not be confusing with the branches"; the plan in Friday Work HQ/product/ship-pipeline). One session is one
 * change and one Ship button: every agent's work is brought into the session's folder, committed onto one branch named for the
 * session, and shipped the project's way:
 *
 *  - pr (the default): a pull request with its proof, its checks watched and fixed, and the person presses Merge.
 *  - green (opt-in per project): the same, and Friday merges it once every check passes.
 *  - main (opt-in per project): committed onto the default branch and pushed, for a project with nobody to review.
 *
 * Whatever the mode, a change that touches a database migration, a secret, deploy config or a major dependency upgrade never merges
 * or reaches main without the person (guardOf). The record is kept whole in each `ship` event, as a verdict is, so the card redraws
 * from the latest one. Pure: ship-run.ts carries it out.
 */

export type ShipMode = "pr" | "green" | "main";
export const SHIP_MODES: readonly ShipMode[] = ["pr", "green", "main"];
export const MODE_WORDS: Record<ShipMode, string> = { pr: "Pull request, you merge", green: "Merge when checks pass", main: "Straight to main" };

export type ShipPhase =
  | "queued" // pressed while agents work (or after asking one for a fix): ships, or updates the pull request, once they finish
  | "combining" // each agent's work brought into the session's folder
  | "committing" // committed, pushed, the pull request opened
  | "checks" // the pull request's checks running (and fixed when they fail)
  | "ready" // checks pass: waiting on the person's Merge (pr mode, or a guarded change)
  | "merging"
  | "merged" // merged or pushed to main; deploys watched
  | "live" // a production deploy reported success
  | "needs" // stopped for the person: needs says why and what they can do
  | "undoing"
  | "undone"
  | "closed"; // the pull request was closed without merging

export type ShipChecks = { pass: number; fail: number; pending: number; total: number; failing: string[] };
export type ShipDeploy = { env: string; state: "pending" | "success" | "failure"; url?: string };
export type ShipNeeds = {
  kind: "conflict" | "running" | "proof" | "checks" | "guard" | "deploy" | "error" | "nothing";
  text: string;
  files?: string[];
};

export type ShipRecord = {
  /** The ship's own id: one press of Ship. A new press after an Undo or a closed pull request starts a new one. */
  id: string;
  mode: ShipMode;
  phase: ShipPhase;
  at: number;
  by: { id: string; name: string };
  /** The agents whose work went in (lane ids), and the ones left out by Ship what's ready. */
  lanes: string[];
  waiting?: string[];
  files: number;
  message?: string;
  branch?: string;
  base?: string;
  sha?: string;
  prUrl?: string;
  checks?: ShipChecks;
  /** What the CI fixer is doing about a failing check, in its own words (ci-fixer.ts ciLine). */
  fixing?: string;
  /** Why this change waits for the person whatever the mode (guardOf). */
  guard?: string[];
  deploys?: ShipDeploy[];
  needs?: ShipNeeds;
  merged?: { sha?: string; at: number; by: string };
  undo?: { prUrl?: string; sha?: string };
  release?: { tag: string; url?: string };
  /** Queued to add the agents' next work to this ship's open pull request, not to start a new one. */
  update?: boolean;
  /** The names of the agents a queued ship waits for, as the card says them. */
  who?: string[];
  /** An agent asked to fix the checks or a clash (askAgent): the queue waits for that agent's turn after this event. */
  asked?: { lane: string; seq: number; why: "checks" | "conflict" };
  /** Each agent's change that went out (its agent.diff's seq), carried from ship to ship: work already shipped isn't offered again. */
  shipped?: Record<string, number>;
  /** How many times new work went onto the open pull request after it was opened. */
  updates?: number;
  /** After the merge: the session's folder back on the default branch and up to date, or why it was left as it was. */
  folder?: { back: boolean; text: string };
  /** The ship fell back to a pull request from straight-to-main (a guarded change, or the folder wasn't on the default branch). */
  note?: string;
};

const ACTIVE: readonly ShipPhase[] = ["queued", "combining", "committing", "checks", "ready", "merging", "merged"];
/** Phases the watcher still looks at: the pull request's checks, a merge, the deploys after it. */
export const isActive = (r: ShipRecord | null | undefined): boolean => !!r && ACTIVE.includes(r.phase);
/** A ship the person can start again from: nothing under way, or it ended. */
export const canStart = (r: ShipRecord | null | undefined): boolean => !r || ["needs", "undone", "closed", "live"].includes(r.phase) || (r.phase === "merged" && !watchingDeploys(r));
const watchingDeploys = (r: ShipRecord) => (r.deploys ?? []).some((d) => d.state === "pending");

/** A ship whose pull request is still open: pressing Ship again adds the new work to it rather than opening another. */
export const canUpdate = (r: ShipRecord | null | undefined): boolean => !!r?.prUrl && !r.merged && ["checks", "ready", "needs"].includes(r.phase) && r.needs?.kind !== "deploy";

export function cleanMode(v: unknown): ShipMode | null {
  return typeof v === "string" && (SHIP_MODES as string[]).includes(v) ? (v as ShipMode) : null;
}

/** The branch a session's change goes on: named for the session, so it reads as the work and never as a timestamp. */
export function sessionBranch(title: string, sid: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 40)
    .replace(/^-|-$/g, "");
  const tail = sid.replace(/[^\w]/g, "").slice(0, 6).toLowerCase();
  return `friday/${slug || "change"}-${tail}`;
}

// ── The guard: what never merges or reaches main without the person ──────────────────────────────────────────────────────────

const MIGRATION = /(^|\/)(migrations?|migrate|db\/migrate|alembic\/versions)\/|\.sql$/i;
const SECRET = /(^|\/)(\.env(\.[\w.-]+)?|\.npmrc|\.pypirc|id_rsa|id_ed25519|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$|\.(pem|key|p12|pfx|keystore)$/i;
const DEPLOY = /(^|\/)(\.github\/workflows\/[^/]+|vercel\.json|netlify\.toml|fly\.toml|render\.ya?ml|railway\.(json|toml)|Procfile|app\.ya?ml|serverless\.ya?ml|Dockerfile[\w.-]*|docker-compose[\w.-]*\.ya?ml|compose\.ya?ml|wrangler\.toml|[\w.-]+\.tf)$|(^|\/)(k8s|kubernetes|helm|charts|terraform|infra)\//i;
const MANIFEST = /(^|\/)package\.json$/;

/** A dependency's major version in a package.json line, `"react": "^18.2.0"` → ["react", 18]. */
function depLine(line: string): [string, number] | null {
  const m = /^\s*"(@?[\w./-]+)"\s*:\s*"[~^>=<\s]*v?(\d+)\.[^"]*"\s*,?\s*$/.exec(line);
  return m ? [m[1]!, Number(m[2])] : null;
}

/** Dependencies whose major version went up in a package.json patch. */
export function majorBumps(patch: string): string[] {
  const was = new Map<string, number>();
  const now = new Map<string, number>();
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("---") || raw.startsWith("+++")) continue;
    const sign = raw[0];
    if (sign !== "-" && sign !== "+") continue;
    const d = depLine(raw.slice(1));
    if (!d || d[0] === "version") continue;
    (sign === "-" ? was : now).set(d[0], d[1]);
  }
  return [...now].filter(([name, v]) => was.has(name) && v > was.get(name)!).map(([name, v]) => `${name} ${was.get(name)} → ${v}`);
}

/** Why a change waits for the person whatever the ship mode: one line per reason, empty when nothing in it is guarded. */
export function guardOf(files: readonly { path: string; patch?: string }[]): string[] {
  const out: string[] = [];
  const first = (re: RegExp) => files.find((f) => re.test(f.path))?.path;
  const mig = first(MIGRATION);
  if (mig) out.push(`A database migration (${mig})`);
  const sec = first(SECRET);
  if (sec) out.push(`A secret or key file (${sec})`);
  const dep = first(DEPLOY);
  if (dep) out.push(`Deploy or CI config (${dep})`);
  const bumps = files.filter((f) => MANIFEST.test(f.path) && f.patch).flatMap((f) => majorBumps(f.patch!));
  if (bumps.length) out.push(`A major upgrade (${bumps.slice(0, 3).join(", ")})`);
  return out;
}

// ── What the watcher does next ──────────────────────────────────────────────────────────────────────────────────────────────

export type ShipLook = {
  pr: "open" | "merged" | "closed";
  checks: ShipChecks;
  /** The CI fixer's watch of this pull request, when there is one: what it is doing, and whether it gave up. */
  ci?: { state: string; line: string } | null;
  draft?: boolean;
  /** GitHub's word on whether it still merges into its base: CONFLICTING once main moved under it. */
  mergeable?: string;
};

export type ShipStep =
  | { kind: "wait" }
  | { kind: "update"; checks: ShipChecks; fixing?: string }
  | { kind: "ready"; checks: ShipChecks }
  | { kind: "merge"; checks: ShipChecks }
  | { kind: "merged" }
  | { kind: "closed" }
  | { kind: "needs"; needs: ShipNeeds; checks: ShipChecks };

const sameChecks = (a: ShipChecks | undefined, b: ShipChecks) => !!a && a.pass === b.pass && a.fail === b.fail && a.pending === b.pending && a.total === b.total;

/**
 * The next step for a ship whose pull request is open: checks running, failing (the CI fixer is on it, or gave up), or passing.
 * Passing merges by itself only in green mode, on an unguarded, non-draft pull request; otherwise it is ready for the person.
 */
export function shipNext(r: ShipRecord, look: ShipLook): ShipStep {
  if (look.pr === "merged") return { kind: "merged" };
  if (look.pr === "closed") return { kind: "closed" };
  const c = look.checks;
  // Main moved under it and the two clash: nothing merges until it is sorted (the agent can, with Ask the agent).
  if (look.mergeable === "CONFLICTING") {
    if (r.phase === "needs" && r.needs?.kind === "conflict") return { kind: "wait" };
    return { kind: "needs", checks: c, needs: { kind: "conflict", text: `It clashes with ${r.base ?? "main"} now: something else changed the same lines.` } };
  }
  const fixLine = look.ci && ["rerunning", "fixing", "pushed"].includes(look.ci.state) ? look.ci.line : undefined;
  if (look.ci?.state === "gave-up") {
    if (r.phase === "needs" && r.needs?.kind === "checks" && sameChecks(r.checks, c)) return { kind: "wait" };
    return { kind: "needs", checks: c, needs: { kind: "checks", text: look.ci.line || `${c.fail} check${c.fail === 1 ? "" : "s"} failing, and the fixes didn't work.`, files: c.failing.slice(0, 5) } };
  }
  const passing = c.total > 0 ? c.fail === 0 && c.pending === 0 : true;
  if (passing && !fixLine) {
    if (r.mode === "green" && !r.guard?.length && !look.draft) return { kind: "merge", checks: c };
    if (r.phase === "ready" && sameChecks(r.checks, c)) return { kind: "wait" };
    return { kind: "ready", checks: c };
  }
  if (r.phase === "checks" && sameChecks(r.checks, c) && r.fixing === fixLine) return { kind: "wait" };
  return { kind: "update", checks: c, ...(fixLine ? { fixing: fixLine } : {}) };
}

/** A deploy list's one word: every environment reported success, one failed, or still going. */
export function deployState(ds: readonly ShipDeploy[]): "none" | "pending" | "success" | "failure" {
  if (!ds.length) return "none";
  if (ds.some((d) => d.state === "failure")) return "failure";
  if (ds.some((d) => d.state === "pending")) return "pending";
  return "success";
}
export const isProduction = (env: string) => /^(prod|production|live)\b/i.test(env.trim());

// ── The card's words ────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ShipMark = "done" | "working" | "needs" | "failed" | "queued";
export type ShipRow = { mark: ShipMark; words: string; right?: string };

const prNo = (url?: string) => /\/pull\/(\d+)/.exec(url ?? "")?.[1];
export const checksWords = (c: ShipChecks) => (c.total ? `${c.pass} of ${c.total}` : "none");

/** The card's title for a ship. */
export function shipTitle(r: ShipRecord): string {
  switch (r.phase) {
    case "queued": return r.asked ? "The agent is fixing it" : r.update ? "Updates the PR when the agents finish" : "Ships when the agents finish";
    case "combining": return "Bringing the work together";
    case "committing": return r.mode === "main" ? "Pushing to main" : "Opening the pull request";
    case "checks": return r.fixing ? "Fixing a failing check" : r.mode === "green" && !r.guard?.length ? "Merges when checks pass" : "Checks running";
    case "ready": return "Ready to merge";
    case "merging": return "Merging";
    case "merged": return r.mode === "main" && !r.prUrl ? "Pushed to main" : "Merged";
    case "live": return "Live";
    case "needs": return "Needs you";
    case "undoing": return "Undoing";
    case "undone": return "Undone";
    case "closed": return "Pull request closed";
  }
}

/** The card's rows: one per step, each with its status mark. */
export function shipRows(r: ShipRecord): ShipRow[] {
  const rows: ShipRow[] = [];
  const n = prNo(r.prUrl);
  const agents = r.lanes.length;
  if (r.phase === "queued") {
    const names = r.who?.length ? r.who.join(", ") : "the agents";
    rows.push({ mark: "working", words: r.asked ? `${names} ${r.asked.why === "conflict" ? "is sorting out the clash" : "is fixing the checks"}` : `Waiting for ${names}` });
    if (!r.update) return rows;
  }
  rows.push({ mark: r.phase === "combining" ? "working" : "done", words: agents > 1 ? `Brought ${agents} agents' work together` : "Your change", right: `${r.files} file${r.files === 1 ? "" : "s"}` });
  if (r.waiting?.length) rows.push({ mark: "queued", words: `${r.waiting.length} agent${r.waiting.length === 1 ? "" : "s"} still working`, right: "ships next" });
  if (r.phase === "combining") return rows;
  if (r.mode === "main" && !r.prUrl) {
    rows.push({ mark: r.phase === "committing" ? "working" : r.sha ? "done" : "failed", words: "Pushed to main", ...(r.sha ? { right: r.sha.slice(0, 7) } : {}) });
  } else {
    rows.push({ mark: r.phase === "committing" ? "working" : r.prUrl ? "done" : "failed", words: n ? `Opened PR #${n}` : "Pull request", ...(r.updates ? { right: `${r.updates} update${r.updates === 1 ? "" : "s"}` } : {}) });
    if (r.checks || ["checks", "ready", "merging", "merged", "live"].includes(r.phase)) {
      const c = r.checks;
      const mark: ShipMark = !c ? "working" : c.fail && !r.fixing ? (r.phase === "needs" ? "failed" : "working") : c.pending || r.fixing ? "working" : "done";
      rows.push({ mark, words: r.fixing ? r.fixing : c && c.fail ? `${c.fail} check${c.fail === 1 ? "" : "s"} failing` : "Checks", ...(c ? { right: checksWords(c) } : {}) });
    }
  }
  if (r.guard?.length) rows.push({ mark: "needs", words: r.guard[0]!, right: "you merge" });
  if (r.merged) rows.push({ mark: "done", words: r.mode === "main" && !r.prUrl ? "On main" : "Merged", ...(r.merged.sha ? { right: r.merged.sha.slice(0, 7) } : {}) });
  for (const d of r.deploys ?? []) rows.push({ mark: d.state === "success" ? "done" : d.state === "failure" ? "failed" : "working", words: isProduction(d.env) ? "Production deploy" : `${d.env} deploy`, ...(d.url ? { right: "open" } : {}) });
  if (r.release) rows.push({ mark: "done", words: `Released ${r.release.tag}` });
  if (r.phase === "undoing" || r.phase === "undone") rows.push({ mark: r.phase === "undone" ? "done" : "working", words: r.undo?.prUrl ? `Revert PR #${prNo(r.undo.prUrl) ?? ""}` : "Reverted on main" });
  return rows;
}

/** Bounds on what a `ship` event may carry, so a record read back is the shape the card draws. */
export function cleanRecord(v: unknown): ShipRecord | null {
  const r = v as ShipRecord | null;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !cleanMode(r.mode) || typeof r.phase !== "string") return null;
  return r;
}
