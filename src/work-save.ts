import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * A thread's work on another of your computers, saved here at the end of each turn (orchestration across computers, 2026-12-18:
 * "work survives a computer going away"). Its folder packed there as `move.pack` packs it for Continue on (runner/move.ts: the branch,
 * its unpushed commits and what isn't committed, as a git bundle), one per repo it works in, kept on this computer, each turn's
 * replacing the one before. When that computer goes away, the thread carries on elsewhere from here (app.ts moveFromSaved).
 *
 * Kept as files beside Friday's data, not in its store: a bundle can be tens of megabytes, and the store is kept in memory.
 */

/** Past this (all of one thread's repos together) nothing is kept that turn: the thread says so once, and a move carries what's pushed. */
export const SAVE_CAP_BYTES = 50 * 1024 * 1024;

/** One repo's work as `move.pack` gives it: enough to unpack it on another computer (runner/move.ts unpackWork). */
export interface SavedPack {
  bundle: string;
  ref: string;
  head: string;
  snapshot: string;
  branch: string;
  remote: string;
  changed: number;
  unpushed: number;
  bytes: number;
  /** The folder's whole tree as packed (runner/move.ts), so a turn that left it as it was isn't packed again. Absent from older runners. */
  tree?: string;
}

export interface SavedWork {
  at: number;
  /** The run.ended this is the work of (its seq in the session log): an older turn's save never replaces a newer one. */
  seq: number;
  /** A later turn end wasn't saved (too big, a repo that didn't pack): this is the work of an earlier one, not the last. */
  stale?: true;
  /** The work it was started from (its parent's, sent when it was placed), before any turn of its own ended. */
  first?: true;
  /** The thread's branch there, when it has one. */
  branch: string;
  /** Its folder first, then each other repo it works in, by the path there. */
  bundles: { repo: string; dir: string; packed: SavedPack }[];
}

export const saveKey = (sid: string, lane: string): string => `friday:worksave:${sid}:${lane}`;

/** Saved when the turn ran on another computer and it did something; a turn here is already here. */
export const shouldSave = (e: { computer?: string; here: string; changed: boolean }): boolean => !!e.computer && e.computer !== e.here && e.changed;

/** The line the thread gets, once, when its work is too big to keep a copy of. */
export const TOO_BIG_LINE = "Work here is too big to keep a copy of each turn; a move carries only what's pushed";

/** What a turn's packs come to: kept, or too big to keep (nothing is kept then, and the copy before stays). */
export const fits = (bundles: SavedWork["bundles"]): boolean => bundles.reduce((n, b) => n + (b.packed.bytes || Buffer.byteLength(b.packed.bundle, "base64")), 0) <= SAVE_CAP_BYTES;

/**
 * What a folder's last save says it was (its HEAD, its whole tree, its branch), for the runner to skip packing it again when it is
 * the same (move.pack `unless`). None for a save that is stale, from an older runner, or of another folder.
 */
export function unlessOf(w: SavedWork | null, dir: string): { head: string; tree: string; branch: string } | undefined {
  const p = w && !w.stale ? w.bundles.find((b) => b.dir === dir)?.packed : undefined;
  return p?.tree ? { head: p.head, tree: p.tree, branch: p.branch } : undefined;
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);

export class WorkSaves {
  /** Writes and marks in flight, by file: one at a time each, so a slow older one can't land over a newer one. */
  private queue = new Map<string, Promise<unknown>>();

  constructor(private dir: string) {}

  /** A session's saves are in a folder of their own, so they all go with it at once. */
  private folder(sid: string): string {
    return path.join(this.dir, hash(`friday:worksave:${sid}`));
  }

  private file(sid: string, lane: string): string {
    return path.join(this.folder(sid), `${hash(saveKey(sid, lane))}.json`);
  }

  private one<T>(f: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.queue.get(f) ?? Promise.resolve()).then(fn, fn);
    const tail = run.catch(() => undefined);
    this.queue.set(f, tail);
    void tail.then(() => this.queue.get(f) === tail && this.queue.delete(f));
    return run;
  }

  private async read(f: string): Promise<SavedWork | null> {
    try {
      const w = JSON.parse(await readFile(f, "utf8")) as SavedWork;
      return Array.isArray(w.bundles) && w.bundles.length ? w : null;
    } catch {
      return null;
    }
  }

  private async write(f: string, w: SavedWork): Promise<void> {
    await mkdir(path.dirname(f), { recursive: true });
    const tmp = `${f}.${randomUUID().slice(0, 8)}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(w));
      await rename(tmp, f);
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
  }

  /** This turn's work kept in place of the last; "too-big" (the last is kept), or "older" when a later turn's is kept already. */
  put(sid: string, lane: string, w: SavedWork): Promise<"saved" | "too-big" | "older"> {
    if (!fits(w.bundles)) return Promise.resolve("too-big");
    const f = this.file(sid, lane);
    return this.one(f, async () => {
      const had = await this.read(f);
      if (had && (had.seq ?? 0) > w.seq) return "older";
      const { stale: _s, ...fresh } = w;
      await this.write(f, fresh);
      return "saved";
    });
  }

  /** A turn end, `seq`, that wasn't saved: the save before it is marked as not the last any more. */
  stale(sid: string, lane: string, seq: number): Promise<void> {
    const f = this.file(sid, lane);
    return this.one(f, async () => {
      const had = await this.read(f);
      if (had && !had.stale && (had.seq ?? 0) < seq) await this.write(f, { ...had, stale: true });
    });
  }

  async get(sid: string, lane: string): Promise<SavedWork | null> {
    return this.read(this.file(sid, lane));
  }

  drop(sid: string, lane: string): Promise<void> {
    const f = this.file(sid, lane);
    return this.one(f, () => rm(f, { force: true }).catch(() => {}));
  }

  /** Every save of a session (deleted, closed): gone with it. */
  async dropSession(sid: string): Promise<void> {
    await rm(this.folder(sid), { recursive: true, force: true }).catch(() => {});
  }

  /** Saves not written in `maxAgeMs` (a thread long finished, a Friday that missed its end): gone. Says how many. */
  async sweep(maxAgeMs: number, now = Date.now()): Promise<number> {
    let n = 0;
    for (const d of await readdir(this.dir).catch(() => [] as string[])) {
      const folder = path.join(this.dir, d);
      const files = await readdir(folder).catch(() => [] as string[]);
      for (const name of files) {
        const f = path.join(folder, name);
        const s = await stat(f).catch(() => null);
        if (s && now - s.mtimeMs > maxAgeMs) {
          await rm(f, { force: true }).catch(() => {});
          if (name.endsWith(".json")) n++;
        }
      }
      if (!(await readdir(folder).catch(() => ["x"])).length) await rm(folder, { recursive: true, force: true }).catch(() => {});
    }
    return n;
  }
}
