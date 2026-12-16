import { parseChangeUrl, type ForgeKind, type RepoRef } from "./detect.js";

/** Reading a remote URL and building a host's own pages: the runner's and the server's, not the page's (which only needs detect.ts). */

/** Where a remote's host and path are, in any of the shapes a remote takes (scp-style, ssh://, https://, credentials in it or not). */
export function splitRemote(remote: string): { host: string; path: string } | null {
  const r = remote.trim();
  let m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?(\[[^\]]+\]|[^/:@]+)(?::\d+)?\/(.+)$/i.exec(r);
  if (!m) m = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(r);
  if (!m) return null;
  const path = m[2]!.replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\.git$/i, "");
  return path ? { host: m[1]!.toLowerCase(), path } : null;
}

/**
 * The repository a remote URL names, and which host it is on. `gitlabHosts` are the self-hosted GitLab hosts this computer knows
 * of (connected in Friday, or listed in FRIDAY_GITLAB_HOSTS); a host named gitlab.<something> is taken for one too.
 */
export function parseRemote(remote: string, gitlabHosts: Iterable<string> = []): RepoRef | null {
  const s = splitRemote(remote);
  if (!s) return null;
  const parts = s.path.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  if (s.host === "github.com" || s.host === "www.github.com") return { kind: "github", host: "github.com", project: `${parts[0]}/${parts[1]}` };
  if (s.host === "bitbucket.org") return { kind: "bitbucket", host: s.host, project: `${parts[0]}/${parts[1]}` };
  const known = new Set([...gitlabHosts].map((h) => h.toLowerCase()));
  if (s.host === "gitlab.com" || known.has(s.host) || /^gitlab\./.test(s.host)) return { kind: "gitlab", host: s.host, project: parts.join("/") };
  return null;
}

/** The page where a change for this branch is opened by hand, for when it couldn't be opened from here. */
export function newChangeUrl(r: RepoRef, base: string, branch: string, scheme: "http" | "https" = "https"): string {
  if (r.kind === "gitlab") return `${scheme}://${r.host}/${r.project}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${encodeURIComponent(branch)}&merge_request%5Btarget_branch%5D=${encodeURIComponent(base)}`;
  if (r.kind === "bitbucket") return `https://bitbucket.org/${r.project}/pull-requests/new?source=${encodeURIComponent(branch)}&dest=${encodeURIComponent(base)}`;
  return `https://github.com/${r.project}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1`;
}

/** A change link for any host, shortened for a label: `group/proj!7` on GitLab, `owner/repo#7` elsewhere. */
export function changeLabel(url: string): string {
  const r = parseChangeUrl(url);
  return r ? `${r.project}${r.kind === "gitlab" ? "!" : "#"}${r.number}` : url;
}

