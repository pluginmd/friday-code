import { parseRemote } from "./remote.js";
import { knownHosts } from "../runner/gitlab-auth.js";

/** The repository a remote URL names, when its host isn't GitHub: GitLab's (any host this computer knows of, or gitlab.com) or Bitbucket's. */
export async function forgeRepoOf(remote: string): Promise<{ kind: "gitlab" | "bitbucket"; host: string; project: string } | null> {
  const r = parseRemote(remote, await knownHosts().catch(() => []));
  return r && r.kind !== "github" ? { kind: r.kind, host: r.host, project: r.project } : null;
}
