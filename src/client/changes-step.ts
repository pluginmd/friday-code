import { nextStep, type Step, type StepInput } from "./git-flow.js";
import { wordsOf } from "../forge/detect.js";

/**
 * The Changes panel's one big button (the approved Changes mock, 2026-12-13): it follows where the work stands, in the order work
 * goes up: Commit N files, Push, Create PR, then the open pull request's own steps (checks running, fix them, Merge when they pass).
 * The commit and push steps are git-flow.ts's nextStep; this adds what comes after a pull request is open.
 */

/** Where the open pull request stands, as GitHub says it (github-status.ts PrStatus), with how many checks have finished. */
export interface PrView {
  state: "open" | "merged" | "closed";
  draft: boolean;
  checks: "passing" | "failing" | "pending" | "none";
  /** False when it conflicts, null while GitHub works that out. */
  mergeable: boolean | null;
}

export type PrimaryKind = Step["kind"] | "checks" | "fix-checks" | "merge-pr" | "open-pr" | "merged";

export interface Primary {
  kind: PrimaryKind;
  label: string;
  icon: Step["icon"];
  /** Nothing to press yet (checks are running, it merged). */
  waiting: boolean;
}

export interface PrimaryInput extends StepInput {
  pr: PrView | null;
  /** Friday can merge it (the session's ship holds this pull request); otherwise the button opens it on GitHub. */
  mergeHere: boolean;
}

export function primaryOf(s: PrimaryInput): Primary {
  const base = nextStep({ ...s, prOpen: s.prOpen && s.pr?.state !== "merged" });
  // Each host's words (forge/detect.ts): GitHub's are as they were.
  const W = wordsOf(s.forge);
  const pr = s.pr;
  // Open, but GitHub hasn't been read yet (or can't be): the way to it, not a button that says "Commit".
  if (s.prOpen && !pr && base.kind === "none") return { kind: "open-pr", label: `View ${W.change}`, icon: "gitPullRequest", waiting: false };
  const pending = base.kind === "none" || base.kind === "pr";
  if (!pr || !s.prOpen || !pending) {
    // A pull request not made yet is "Create PR" here (the form is inline), not "Create pull request".
    return base.kind === "pr" ? { kind: "pr", label: `Create ${W.short}`, icon: "gitPullRequest", waiting: false } : { ...base, waiting: base.kind === "none" };
  }
  if (pr.state === "merged") return { kind: "merged", label: "Merged", icon: "check", waiting: true };
  if (pr.state === "closed") return { kind: "none", label: "Closed", icon: null, waiting: true };
  if (pr.checks === "pending") return { kind: "checks", label: "Checks running", icon: null, waiting: true };
  if (pr.checks === "failing") return { kind: "fix-checks", label: "Fix the failing checks", icon: null, waiting: false };
  if (pr.mergeable === false) return { kind: "open-pr", label: "Open it to fix the conflicts", icon: "external", waiting: false };
  if (pr.draft) return { kind: "open-pr", label: `Open the draft on ${W.name}`, icon: "external", waiting: false };
  return s.mergeHere ? { kind: "merge-pr", label: "Merge", icon: "gitMerge", waiting: false } : { kind: "open-pr", label: `Merge on ${W.name}`, icon: "external", waiting: false };
}

/**
 * "8/12 checks" while they run, "12/12 checks passed" once they have, "2/12 checks failed": the line over the button. `done` counts
 * every finished check, passed or not, so failing is said by `failed` (it said "10/12 checks failed" of one failure in ten finished).
 */
export function checksLine(done: number, total: number, state: PrView["checks"], failed?: number): string {
  if (!total) return state === "none" ? "No checks" : "";
  if (state === "failing") return failed ? `${failed}/${total} checks failed` : "Checks failed";
  if (state === "pending") return `${done}/${total} checks`;
  return `${total}/${total} checks passed`;
}

/**
 * What a commit takes when pressed, and which rows are ticked for it: what is staged; else the agent's files; else everything changed
 * here (the same order as GitFlow.tsx's commitKind). A ticked row is one that goes in.
 */
export function commitSet(s: { staged: string[]; unstaged: string[]; untracked: string[]; conflicted: number }, agent: string[]): { kind: "staged" | "files" | "all" | null; paths: Set<string> } {
  const all = [...new Set([...s.staged, ...s.unstaged, ...s.untracked])];
  if (s.staged.length) return { kind: "staged", paths: new Set(s.staged) };
  if (agent.length && !s.conflicted) return { kind: "files", paths: new Set(all.filter((p) => agent.some((a) => a === p || p.endsWith(`/${a}`)))) };
  if (all.length && !s.conflicted) return { kind: "all", paths: new Set(all) };
  return { kind: null, paths: new Set() };
}

/**
 * Ticking or unticking a row: the paths to stage and to unstage. With something staged, a tick is the stage itself. With nothing
 * staged the ticks are only what a commit would take, so changing one stages the whole chosen set (one fewer, or one more).
 */
export function tick(set: { kind: "staged" | "files" | "all" | null; paths: Set<string> }, path: string, on: boolean): { stage: string[]; unstage: string[] } {
  if (set.kind === "staged") return on ? { stage: [path], unstage: [] } : { stage: [], unstage: [path] };
  const next = new Set(set.paths);
  if (on) next.add(path);
  else next.delete(path);
  return { stage: [...next], unstage: [] };
}
