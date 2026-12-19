import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";

/**
 * A thread moved from one of your computers to another (Continue on by hand, or Friday when its computer went away; orchestration
 * across computers, 2026-12-18), kept in Redis so it outlives a restart of Friday: only the computer it moved to may hold its lane
 * from then on. The old computer's runner coming back by itself (it keeps its turn for hours, runner.ts stayAttached) is turned away
 * and stays stopped, rather than taking the thread back and closing the moved one.
 *
 * And one move at a time per thread (`lock`): a move by hand and one by Friday, or the old computer linking again while its thread is
 * still being moved, wait for it rather than running the thread twice.
 */

export interface MovedRecord {
  sid: string;
  lane: string;
  /** The computer it moved from and to, by their link ids ("" is this computer). */
  from: string;
  to: string;
  at: number;
  /** Its copy on `from` was stopped, and the thread told, when that computer was back. */
  stopped?: true;
}

/** A move holds its thread this long at most: a clone and a start there are the slow part, ten minutes each at worst. */
export const MOVE_LOCK_MS = 25 * 60_000;

/** Kept a month: a computer asleep longer than that has long since had its runner give up. */
const KEEP_S = 30 * 86_400;

/**
 * Why a runner attaching to a lane that moved is turned away, or null when it may attach: only the computer the lane moved to holds
 * it. Said in a WebSocket close (123 bytes at most).
 */
export function staleAttach(rec: MovedRecord | null, computer: string): string | null {
  if (!rec || computer === rec.to) return null;
  return "This thread moved to another computer, so this copy stays stopped.";
}

export class ThreadMoves {
  constructor(
    private redis: Redis,
    private prefix: string,
  ) {}

  private get key(): string {
    return `${this.prefix}local:moved`;
  }
  private lockKey(sid: string): string {
    return `${this.prefix}local:moving:${sid}`;
  }

  async record(r: MovedRecord): Promise<void> {
    await this.redis.multi().hset(this.key, `${r.sid}|${r.lane}`, JSON.stringify(r)).expire(this.key, KEEP_S).exec();
  }

  async get(sid: string, lane: string): Promise<MovedRecord | null> {
    const raw = await this.redis.hget(this.key, `${sid}|${lane}`).catch(() => null);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as MovedRecord;
    } catch {
      return null;
    }
  }

  /** Put back as it was before a move that didn't happen after all (its start there failed). */
  async restore(sid: string, lane: string, was: MovedRecord | null): Promise<void> {
    if (was) await this.record(was);
    else await this.redis.hdel(this.key, `${sid}|${lane}`);
  }

  /** Every thread moved off a computer (by its ids, now and before) whose copy there isn't stopped yet. */
  async from(ids: string[]): Promise<MovedRecord[]> {
    const all = await this.redis.hgetall(this.key).catch(() => ({}) as Record<string, string>);
    const out: MovedRecord[] = [];
    for (const raw of Object.values(all)) {
      try {
        const r = JSON.parse(raw) as MovedRecord;
        if (ids.includes(r.from) && !ids.includes(r.to) && !r.stopped) out.push(r);
      } catch {
        // A record that doesn't read: left for the month it is kept.
      }
    }
    return out;
  }

  async markStopped(r: MovedRecord): Promise<void> {
    const now = await this.get(r.sid, r.lane);
    if (now && now.at === r.at) await this.record({ ...now, stopped: true });
  }

  async dropSession(sid: string): Promise<void> {
    const fields = (await this.redis.hkeys(this.key).catch(() => [] as string[])).filter((f) => f.startsWith(`${sid}|`));
    if (fields.length) await this.redis.hdel(this.key, ...fields);
  }

  /** This thread held for one move: a token to let it go with, or null when another move has it. */
  async lock(sid: string, ms = MOVE_LOCK_MS): Promise<string | null> {
    const token = randomUUID();
    return (await this.redis.set(this.lockKey(sid), token, "PX", ms, "NX")) ? token : null;
  }

  async unlock(sid: string, token: string): Promise<void> {
    await this.redis.eval('if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end', 1, this.lockKey(sid), token);
  }

  /** This thread is being moved now. */
  async busy(sid: string): Promise<boolean> {
    return (await this.redis.exists(this.lockKey(sid))) > 0;
  }

  /** The threads being moved now. */
  async moving(): Promise<string[]> {
    const out: string[] = [];
    let cursor = "0";
    do {
      const [next, keys] = await this.redis.scan(cursor, "MATCH", this.lockKey("*"), "COUNT", 200);
      cursor = next;
      out.push(...keys.map((k) => k.slice(this.lockKey("").length)));
    } while (cursor !== "0");
    return out;
  }

  /** Waits until no thread is being moved (or `maxMs` passed): what links a computer again comes after any move under way. */
  async settled(maxMs = MOVE_LOCK_MS, stepMs = 1_000): Promise<boolean> {
    const until = Date.now() + maxMs;
    while ((await this.moving()).length) {
      if (Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, stepMs));
    }
    return true;
  }
}
