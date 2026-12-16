/**
 * The Pull request panel's flow (PrPanel.tsx, pr-flow.tsx; Arun, 2026-12-13: "Yes build it"): the pure parts, shared by the page and
 * the runner. Which one button the panel's action bar shows for where the pull request stands, what GitHub's refusals mean in words,
 * a check's log cut to its end, and which files are still to be looked at once some were marked Viewed.
 */

/** What the runner reads on top of the route's answer: the head it was looked at with, review threads, which checks are required. */
export interface PrThread {
  id: string;
  resolved: boolean;
  outdated: boolean;
  path: string;
  line: number | null;
  /** The person may resolve it (GitHub says). */
  canResolve: boolean;
  comments: { author: string; body: string; at: number }[];
}

export interface PrExtra {
  /** The head commit as GitHub has it now: what a merge is guarded with, and what "new commits" is compared against. */
  head: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  mergeable: "mergeable" | "conflicting" | "unknown";
  /** GitHub's mergeStateStatus: CLEAN, BEHIND, BLOCKED, DIRTY, UNSTABLE, DRAFT, HAS_HOOKS, UNKNOWN. */
  mergeState: string;
  /** Auto-merge is on: by whom, and how it will merge. */
  autoMerge: { method: string; by: string } | null;
  /** The repository lets a pull request turn auto-merge on. */
  autoMergeAllowed: boolean;
  /** The base branch merges through a queue. */
  queue: boolean;
  inQueue: boolean;
  methods: { squash: boolean; merge: boolean; rebase: boolean };
  /** The checks the base branch requires, by name. */
  required: string[];
  threads: PrThread[];
  /** There are more threads than were read. */
  threadsMore: boolean;
  viewer: string;
  /** Its branch is gone (deleted after the merge). */
  branchGone: boolean;
  /** From a fork: its branch isn't this repository's to delete. */
  fork: boolean;
  mergeCommit?: string;
  deleteOnMerge: boolean;
}

export type Kind = "running" | "failing" | "changes" | "waiting" | "conflict" | "behind" | "ready" | "queue" | "draft" | "auto" | "merged" | "closed";

export interface KindInput {
  merged: boolean;
  closed: boolean;
  draft: boolean;
  conflicts: boolean;
  behind: boolean;
  fails: number;
  pending: number;
  review?: string;
  auto?: boolean;
  queue?: boolean;
}

/** Where the pull request stands, as the one thing to do about it. The order is the order of what blocks it first. */
export function kindOf(o: KindInput): Kind {
  if (o.merged) return "merged";
  if (o.closed) return "closed";
  if (o.draft) return "draft";
  if (o.conflicts) return "conflict";
  if (o.fails) return "failing";
  if (o.review === "changes_requested") return "changes";
  if (o.behind) return "behind";
  if (o.auto) return "auto";
  if (o.pending) return "running";
  if (o.review === "review_required") return "waiting";
  return o.queue ? "queue" : "ready";
}

export interface Primary {
  /** What the button does: the panel maps each to a call. */
  act: "merge" | "queue" | "auto_merge" | "auto_merge_off" | "fix_checks" | "send_comments" | "resolve_conflicts" | "update_branch" | "ready" | "reopen" | "revert";
  label: string;
  /** Only the Squash and merge button is a split button, with the merge methods behind its caret. */
  split?: boolean;
  /** Quiet: a secondary button (what is already done, or the one thing left after a merge). */
  quiet?: boolean;
  /** Why it can't be pressed now, when it can't. */
  off?: string;
}

export interface PrimaryInput extends KindInput {
  /** The person may act: steers the session, the agent is there for what is handed to it. */
  may: boolean;
  /** The agent is there for what is handed to it. */
  agent: boolean;
  /** The repository lets auto-merge be turned on. */
  autoAllowed: boolean;
  /** Review threads still open. */
  open: number;
  /** The head is known (a merge is guarded with it). */
  head: boolean;
  /** Where it is, for the words that name the host: absent is GitHub, whose wording is as it always was. */
  forge?: "github" | "gitlab" | "bitbucket";
}

/** The action bar's one primary button for each state, with why it is off when it is. */
export function primaryFor(i: PrimaryInput): Primary {
  const k = kindOf(i);
  const gate = (p: Primary, needs: "person" | "agent" | "head" | null): Primary => {
    if (!i.may) return { ...p, off: "Only the person steering this session can do that." };
    if (needs === "agent" && !i.agent) return { ...p, off: "Its agent isn't connected: start or reconnect it first." };
    if (needs === "head" && !i.head) return { ...p, off: `Waiting for ${i.forge === "gitlab" ? "GitLab" : i.forge === "bitbucket" ? "Bitbucket" : "GitHub"} to say which commit this is.` };
    return p;
  };
  switch (k) {
    case "ready":
      return gate({ act: "merge", label: "Squash and merge", split: true }, "head");
    case "queue":
      return gate({ act: "queue", label: "Add to merge queue" }, "head");
    case "running":
    case "waiting":
      return i.autoAllowed ? gate({ act: "auto_merge", label: "Turn on auto-merge", split: true }, "head") : { act: "auto_merge", label: k === "running" ? "Checks are running" : "Waiting on a review", off: "Auto-merge is off for this repository, so it can't merge itself when this finishes." };
    case "auto":
      return gate({ act: "auto_merge_off", label: "Turn off auto-merge", quiet: true }, null);
    case "failing":
      return gate({ act: "fix_checks", label: "Fix the failing checks" }, "agent");
    case "changes":
      return gate({ act: "send_comments", label: i.open > 1 ? `Send ${i.open} to the agent` : "Send the comments to the agent" }, "agent");
    case "conflict":
      return gate({ act: "resolve_conflicts", label: "Resolve conflicts with AI" }, "agent");
    case "behind":
      return gate({ act: "update_branch", label: "Update branch" }, "head");
    case "draft":
      return gate({ act: "ready", label: "Mark ready for review" }, null);
    case "closed":
      return gate({ act: "reopen", label: "Reopen", quiet: true }, null);
    case "merged":
      return gate({ act: "revert", label: i.forge === "gitlab" ? "Revert MR" : "Revert PR", quiet: true }, null);
  }
}

export type GhError = "rate" | "network" | "auth" | "head" | "other";

/** What GitHub's refusal (or none answering) means, from the words the runner gives back. */
export function ghErrorKind(message: string): GhError {
  const m = message.toLowerCase();
  if (/head branch was modified|head sha|expected_head|expected head|sha does not match/.test(m)) return "head";
  if (/rate limit|secondary rate|abuse detection|too many requests|answered (403|429)/.test(m)) return "rate";
  if (/connect (?:github|gitlab) first|didn't accept the login|bad credentials|requires authentication|answered 401|sign.?in|not logged in/.test(m)) return "auth";
  if (/fetch failed|network|econn|enotfound|etimedout|timed out|timeout|aborted|no machine|unreachable|couldn't reach/.test(m)) return "network";
  return "other";
}

/** The words for each, for the panel's error page: its title, what to do, and whether trying again can help. */
export const GH_ERROR_WORDS: Record<Exclude<GhError, "head" | "other">, { title: string; body: string }> = {
  network: { title: "Couldn't reach GitHub", body: "Check this computer's connection, then try again." },
  rate: { title: "GitHub is limiting requests", body: "It does this even when your quota is not used up. Wait a little, then try again." },
  auth: { title: "GitHub didn't accept the sign-in", body: "Sign in again with gh auth login on this computer, then try again." },
};

/** The same, for GitLab: its token is made in its own settings, not by `gh auth login`. */
export const GITLAB_ERROR_WORDS: Record<Exclude<GhError, "head" | "other">, { title: string; body: string }> = {
  network: { title: "Couldn't reach GitLab", body: "Check this computer's connection, then try again." },
  rate: { title: "GitLab is limiting requests", body: "Wait a little, then try again." },
  auth: { title: "GitLab didn't accept the sign-in", body: "Add a new personal access token for it in Settings, then try again." },
};

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/**
 * A job's log cut to the part that matters: GitHub's timestamps and colour codes dropped, group markers dropped, and the last `max`
 * lines up to the last error line (the failure is there; what follows is the runner cleaning up). Nothing is read as an instruction:
 * these lines are shown, never sent anywhere.
 */
export function trimLog(raw: string, max = 40): { lines: string[]; total: number; more: boolean } {
  const all = raw
    .split(/\r?\n/)
    .map((l) => l.replace(ANSI, "").replace(/^﻿/, "").replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ""))
    .filter((l) => l.trim() && !/^##\[(group|endgroup)\]/.test(l))
    .map((l) => l.replace(/^##\[(error|warning|notice)\]/, (_m, k: string) => (k === "error" ? "Error: " : "")));
  let end = all.length;
  for (let i = all.length - 1; i >= 0; i--) {
    if (/^Error: /.test(all[i]!)) {
      end = Math.min(all.length, i + 1);
      break;
    }
  }
  const cut = all.slice(0, end);
  return { lines: cut.slice(-Math.max(max, 1)), total: cut.length, more: cut.length > max };
}

// ── Viewed ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Where a file's Viewed mark is kept: per pull request and file, with the head it was marked at (stored on this computer only). */
export const viewedKey = (prUrl: string) => `friday.prp.viewed.${prUrl}`;

/** path → the head sha the file was marked viewed at. */
export type ViewedMap = Record<string, string>;

export function readViewed(raw: string | null): ViewedMap {
  try {
    const j = JSON.parse(raw ?? "{}") as unknown;
    if (!j || typeof j !== "object" || Array.isArray(j)) return {};
    const out: ViewedMap = {};
    for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (typeof v === "string" && v) out[k.slice(0, 500)] = v.slice(0, 64);
    return out;
  } catch {
    return {};
  }
}

/**
 * Which viewed files a push has touched since: a file marked viewed at an older head counts as viewed only while it has not changed
 * since, and the panel can only tell from the diff's own numbers (`sig`: lines added and removed and its patch's length), kept with
 * the mark. A file marked at the current head is viewed.
 */
export function viewedState(map: ViewedMap, sigs: Record<string, string>, head: string): { viewed: Set<string>; changed: Set<string> } {
  const viewed = new Set<string>();
  const changed = new Set<string>();
  for (const [path, mark] of Object.entries(map)) {
    if (!(path in sigs)) continue;
    // A mark is "head|sig": the sig of the file when it was marked.
    const bar = mark.indexOf("|");
    const [at, sig] = bar < 0 ? [mark, ""] : [mark.slice(0, bar), mark.slice(bar + 1)];
    if (at === head || (sig && sig === sigs[path])) viewed.add(path);
    else changed.add(path);
  }
  return { viewed, changed };
}

export const markOf = (head: string, sig: string) => `${head}|${sig}`;
