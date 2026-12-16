import { spawn } from "node:child_process";
import { cp, lstat, readdir, stat } from "node:fs/promises";
import path from "node:path";

/**
 * A new copy's check caches, warm from the main checkout's (the checks research, 2026-12-14, recommendation 7; Orca's
 * worktree.sharedDirectories, Conductor, Codex's cache): the type checker's build info, ESLint's cache, pytest's, mypy's, ruff's, the
 * test runners' and the frameworks' caches, so a thread's first check isn't cold. Copied, never linked, so one copy's check can't
 * scribble on another's (and Windows has no safe symlink to lean on): a copy-on-write clone on a Mac (APFS) and where Linux's disk
 * reflinks, a plain copy otherwise, and on a plain copy nothing over SIZE_CAP. node_modules (and its .cache) is cloned on its own
 * (workspaces.ts cloneDeps). Never fails a copy: a cache that can't come is left cold.
 */

/** Cache files and folders at a project's top, by name; *.tsbuildinfo too. */
export const CACHE_NAMES = [".eslintcache", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".jest-cache", ".vitest", ".turbo", ".nx/cache", ".next/cache", ".parcel-cache", ".svelte-kit/output"];
/** On a plain copy (no copy-on-write), anything bigger stays cold: copying it would cost more than the cold run. */
const SIZE_CAP = 200 * 1024 * 1024;

const quiet = (bin: string, args: string[], ms: number) =>
  new Promise<boolean>((resolve) => {
    const p = spawn(bin, args, { stdio: "ignore", windowsHide: true });
    const t = setTimeout(() => p.kill("SIGKILL"), ms);
    p.on("error", () => (clearTimeout(t), resolve(false)));
    p.on("exit", (c) => (clearTimeout(t), resolve(c === 0)));
  });

async function sizeOf(p: string, cap: number): Promise<number> {
  let n = 0;
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (n > cap) return;
      const f = path.join(d, e.name);
      if (e.isDirectory()) await walk(f);
      else if (e.isFile()) n += (await stat(f).catch(() => ({ size: 0 }))).size;
    }
  };
  const s = await lstat(p).catch(() => null);
  if (!s) return 0;
  if (s.isFile()) return s.size;
  await walk(p);
  return n;
}

/** The caches under `from`'s top that `to` hasn't got yet, as paths from the top. */
export async function cachesToWarm(from: string, to: string): Promise<string[]> {
  const top = await readdir(from).catch(() => [] as string[]);
  const names = [...CACHE_NAMES, ...top.filter((n) => n.endsWith(".tsbuildinfo"))];
  const out: string[] = [];
  for (const n of names) {
    const s = await lstat(path.join(from, n)).catch(() => null);
    if (!s || s.isSymbolicLink()) continue;
    if (await lstat(path.join(to, n)).then(() => true, () => false)) continue;
    out.push(n);
  }
  return out;
}

/** Copies `from`'s check caches into `to` (a new copy of the same project): how many came. */
export async function warmCaches(from: string, to: string): Promise<number> {
  let n = 0;
  for (const rel of await cachesToWarm(from, to)) {
    const src = path.join(from, rel);
    const dst = path.join(to, rel);
    let ok = false;
    if (process.platform === "darwin") ok = await quiet("cp", ["-c", "-R", src, dst], 60_000);
    else if (process.platform === "linux") ok = await quiet("cp", ["-R", "--reflink=auto", src, dst], 60_000);
    if (!ok && (await sizeOf(src, SIZE_CAP)) <= SIZE_CAP) ok = await cp(src, dst, { recursive: true, errorOnExist: false, force: false }).then(() => true, () => false);
    if (ok) n++;
  }
  return n;
}
