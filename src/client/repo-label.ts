import type { DiffFile } from "../types.js";

/* Repo names and what changed in each, apart from across-repos.ts so the first screen loads only these (test/client-bundle.test.ts). */

/** A copy Friday made of a repo (`~/.friday/worktrees/api-1a2b3c4d`) is named for the repo, not the copy. */
export function repoLabel(dir: string): string {
  const base = dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? dir;
  return /[\\/]worktrees[\\/][^\\/]+[\\/]?$/.test(dir) ? base.replace(/-[0-9a-f]{8}$/, "") : base;
}

export interface RepoChange {
  /** The other repo's folder, or "" for the lane's own. */
  repo: string;
  name: string;
  files: DiffFile[];
}

/**
 * The repos a lane's changes are in, its own first, each named. `committed`: the files committed since the diff was read
 * (folder.committed's paths, by repo), left out, so a repo all committed isn't offered again until the next turn's diff.
 */
export function reposChanged(files: DiffFile[], home: string, committed: { repo?: string; paths?: string[] }[] = []): RepoChange[] {
  const done = new Set(committed.flatMap((c) => (c.paths ?? []).map((p) => `${c.repo ?? ""}\0${p}`)));
  const by = new Map<string, DiffFile[]>();
  for (const f of files) {
    const k = f.repo ?? "";
    if ([...done].some((d) => d.startsWith(`${k}\0`) && (d === `${k}\0${f.path}` || d.endsWith(`/${f.path}`)))) continue;
    by.set(k, [...(by.get(k) ?? []), f]);
  }
  return [...by.entries()].sort(([a], [b]) => (a ? 1 : 0) - (b ? 1 : 0)).map(([repo, fs]) => ({ repo, name: repoLabel(repo || home), files: fs }));
}
