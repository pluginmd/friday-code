/**
 * Which code host a repository or a change link belongs to, and the words that host uses. Pure: the page and the runner both read it.
 *
 * A change link says it itself where it can: GitLab's always carry `/-/merge_requests/<n>`, on any host, self-hosted included.
 * A remote URL is only ever a guess for a host that is not gitlab.com or github.com, so those are told by the hosts the person
 * connected (runner/gitlab-auth.ts) and by a `gitlab.` name.
 */

export type ForgeKind = "github" | "gitlab" | "bitbucket";

/** A pull request or merge request, found by its link. `project` is owner/repo on GitHub and the whole group/subgroup/project path on GitLab. */
export interface ChangeRef {
  kind: ForgeKind;
  host: string;
  project: string;
  number: number;
  /** http or https, as the link has it: a self-hosted GitLab may be plain http inside a company. */
  scheme: "http" | "https";
}

/** A repository, found by its remote. */
export interface RepoRef {
  kind: ForgeKind;
  host: string;
  project: string;
}

export interface Words {
  /** The host's name. */
  name: string;
  /** "pull request" / "merge request", and the short and plural forms. */
  change: string;
  Change: string;
  short: string;
  changes: string;
}

const GITHUB: Words = { name: "GitHub", change: "pull request", Change: "Pull request", short: "PR", changes: "pull requests" };
const GITLAB: Words = { name: "GitLab", change: "merge request", Change: "Merge request", short: "MR", changes: "merge requests" };
const BITBUCKET: Words = { name: "Bitbucket", change: "pull request", Change: "Pull request", short: "PR", changes: "pull requests" };

/** What each host calls it. A merge request is said only where the host says so: GitHub's wording stays as it always was. */
export const wordsOf = (kind: ForgeKind | null | undefined): Words => (kind === "gitlab" ? GITLAB : kind === "bitbucket" ? BITBUCKET : GITHUB);

const HOST = "[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::\\d{1,5})?";
const GITLAB_MR = new RegExp(`^(https?)://(${HOST})/((?:[^/\\s?#]+/)*[^/\\s?#]+)/-/merge_requests/(\\d+)(?=[/?#]|$)`, "i");
const GITHUB_PR = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/;
const BITBUCKET_PR = /^https:\/\/bitbucket\.org\/([^/\s]+)\/([^/\s]+)\/pull-requests\/(\d+)/;

/** A change link as what it names; null for anything else. GitHub's is read exactly as parsePrUrl always has. */
export function parseChangeUrl(url: string): ChangeRef | null {
  const u = url.trim();
  const gh = GITHUB_PR.exec(u);
  if (gh) return { kind: "github", host: "github.com", project: `${gh[1]}/${gh[2]}`, number: Number(gh[3]), scheme: "https" };
  const gl = GITLAB_MR.exec(u);
  if (gl) return { kind: "gitlab", host: gl[2]!.toLowerCase(), project: gl[3]!.replace(/\.git$/i, ""), number: Number(gl[4]), scheme: gl[1]!.toLowerCase() as "http" | "https" };
  const bb = BITBUCKET_PR.exec(u);
  if (bb) return { kind: "bitbucket", host: "bitbucket.org", project: `${bb[1]}/${bb[2]}`, number: Number(bb[3]), scheme: "https" };
  return null;
}

/** A change's own page, from where it is: for links the page builds (a commit, the open-on button). */
export function commitUrl(ref: Pick<ChangeRef, "kind" | "host" | "project" | "scheme">, sha: string): string {
  if (ref.kind === "gitlab") return `${ref.scheme}://${ref.host}/${ref.project}/-/commit/${sha}`;
  if (ref.kind === "bitbucket") return `https://bitbucket.org/${ref.project}/commits/${sha}`;
  return `https://github.com/${ref.project}/commit/${sha}`;
}

/** The words for a change link's host. */
export const wordsOfUrl = (url: string): Words => wordsOf(parseChangeUrl(url)?.kind);
/** What leads a change's number: GitLab's merge requests are `!7`, GitHub's pull requests `#7`. */
export const numberMark = (kind: ForgeKind | null | undefined): string => (kind === "gitlab" ? "!" : "#");
