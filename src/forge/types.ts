import type { PrComment } from "../pr-feedback.js";
import type { CheckFailure } from "../pr-checks.js";
import type { PrExtra } from "../pr-panel-state.js";
import type { PrCommit, PrFile, PrAction, DraftComment } from "../runner/pr-actions.js";
import type { ForgeKind, Words } from "./detect.js";

/**
 * What the pull request panel, the Changes tab, the ship loop and the sidebar need from a code host. GitHub is the first driver
 * (forge/github.ts, over what runner/ already had), GitLab the second (forge/gitlab.ts, REST API v4). Bitbucket is a stub
 * (forge/bitbucket.ts) that shows the interface fits it.
 *
 * The four reads that run as ops on the runner (status, detail, failures, feedback) answer `{ error }` rather than throw, as they always have.
 *
 * Two answers keep `gh`'s own JSON shape on purpose: `statusJson` and `detailJson`. The server (github-status.ts fromGh,
 * pr-detail.ts prDetailFromGh) and its tests read that shape, and a driver for another host speaks it so that nothing above
 * the runner has to know which host it is. Everything else is already Friday's own shape.
 *
 * Whatever a host has no counterpart for is said in words that name the host (a thrown Error), never silently skipped.
 */

export type { ForgeKind, Words };

/** Where a call runs: the folder, for the one driver that asks a CLI (gh) rather than the host's API. */
export interface ForgeCtx {
  cwd: string;
}

export interface ForgeAccount {
  connected: boolean;
  host: string;
  login?: string;
  avatar?: string;
  /** Where the login comes from: an environment variable, the host's CLI, Friday's own sealed store. */
  source?: "env" | "cli" | "friday";
  error?: string;
}

export interface CreateInput {
  /** The folder's root, and its origin as `git remote get-url` says it. */
  cwd: string;
  remote: string;
  branch: string;
  base: string;
  title: string;
  body: string;
  draft?: boolean;
}

export interface ActParams {
  url: string;
  action: PrAction;
  method?: string;
  body?: string;
  head?: string;
  id?: string;
  comments?: DraftComment[];
  thread?: string;
  reviewers?: string[];
  link?: string;
}
export interface ActResult {
  ok: true;
  note?: string;
  url?: string;
}

export interface Forge {
  readonly kind: ForgeKind;
  readonly words: Words;

  /** Who this computer is signed in as on the host, or that it isn't. */
  account(host?: string): Promise<ForgeAccount>;

  /** Open a change for a pushed branch. `url` null with `why`: it couldn't be opened from here. */
  create(i: CreateInput): Promise<{ url: string | null; why: string }>;
  /** The host's page for opening one by hand, when `create` couldn't. */
  newChangeUrl(remote: string, base: string, branch: string): string | null;

  /** gh's `pr view --json state,isDraft,reviewDecision,statusCheckRollup,mergeable,mergeStateStatus,mergedAt,headRefOid` (read-only). */
  statusJson(ctx: ForgeCtx, url: string): Promise<Record<string, unknown> | { error: string }>;
  /** gh's `pr view --json <PR_DETAIL_FIELDS>`: the whole change for the panel (read-only). */
  detailJson(ctx: ForgeCtx, url: string): Promise<Record<string, unknown> | { error: string }>;
  /** The checks that failed, with the end of each one's log, and how many still run. */
  failures(ctx: ForgeCtx, url: string): Promise<{ failures: CheckFailure[]; pending: number } | { error: string }>;
  /** What reviewers have said, one flat list, oldest first. Who may write to the repository is on each (pr-feedback.ts fromWriter). */
  feedback(ctx: ForgeCtx, url: string): Promise<{ comments: PrComment[] } | { error: string }>;

  /** What the panel reads beyond the route: head, threads, required checks, auto-merge, merge methods. */
  panel(p: { url: string; base?: string }): Promise<PrExtra>;
  /** A check's log cut to its end; `none` says why there isn't one. */
  checkLog(p: { url: string; link: string; lines?: number }): Promise<{ lines: string[]; total: number; more: boolean } | { none: string }>;
  files(p: { url: string }): Promise<{ files: PrFile[] }>;
  detail(p: { url: string }): Promise<{ body: string; commits: PrCommit[] }>;

  /**
   * Everything the person presses: merge, approve, request changes, mark ready, re-run, update the branch, a draft review, and the panel's own
   * (close, reopen, draft, delete the branch, auto-merge and its off, queue, revert, resolve, unresolve and reply to a thread, comment,
   * request a review, re-run one check). Auto-merge is GitHub's word for what GitLab calls "merge when pipeline succeeds".
   */
  act(p: ActParams): Promise<ActResult>;
}
export type { PrAction };
