import { parseChangeUrl, type ForgeKind } from "./detect.js";
import { parseRemote } from "./remote.js";
import type { Forge } from "./types.js";

export * from "./detect.js";
export * from "./remote.js";
export type { Forge, ForgeAccount, ForgeCtx, CreateInput, ActParams, ActResult } from "./types.js";

/**
 * The drivers, by host. Loaded when first wanted, not at import: the runner files each driver wraps import this one to dispatch, and
 * a driver imports them back.
 */
export async function forgeOfKind(kind: ForgeKind): Promise<Forge> {
  switch (kind) {
    case "gitlab":
      return (await import("./gitlab.js")).gitlabForge;
    case "bitbucket":
      return (await import("./bitbucket.js")).bitbucketForge;
    default:
      return (await import("./github.js")).githubForge;
  }
}

/** The driver for a pull or merge request link. A link no host claims goes to GitHub's, which says in its own words that it isn't one. */
export async function forgeForUrl(url: string): Promise<Forge> {
  return forgeOfKind(parseChangeUrl(url)?.kind ?? "github");
}

/** The self-hosted GitLab hosts this computer knows of (connected in Friday, or FRIDAY_GITLAB_HOSTS), for reading a remote. */
export async function gitlabHostsKnown(): Promise<string[]> {
  return (await import("../runner/gitlab-auth.js")).knownHosts();
}

/** The driver for a repository's remote: GitLab's where the remote is on a GitLab host, else GitHub's, as it has always been. */
export async function forgeOfRemote(remote: string): Promise<Forge> {
  return forgeOfKind(parseRemote(remote, await gitlabHostsKnown())?.kind ?? "github");
}

/**
 * The driver for a folder's origin, given what `git remote get-url` says and what the config holds: a url.<x>.insteadOf (a mirror, a
 * local copy) rewrites the first, so the host is read from either, and a host that isn't GitHub's wins. The remote that named it comes back with it.
 */
export async function forgeOfRemotes(urls: string[]): Promise<{ forge: Forge; remote: string }> {
  const first = urls.find(Boolean) ?? "";
  for (const u of urls) {
    if (!u) continue;
    const forge = await forgeOfRemote(u);
    if (forge.kind !== "github") return { forge, remote: u };
  }
  return { forge: await forgeOfKind("github"), remote: first };
}
