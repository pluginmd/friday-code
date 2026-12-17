import assert from "node:assert/strict";
import test from "node:test";
import { compactAt, shouldCompact } from "../src/engine/hub.js";
import type { EventBody, SessionEvent } from "../src/types.js";

/** When Friday has a coding tool compact its conversation before a turn (Arun, 2026-10-24: "optimizing token spends"). */

const ev = (seq: number, body: object, lane?: string) => ({ seq, ts: seq, actor: { id: "a", name: "A", kind: "agent" }, body: body as EventBody, ...(lane ? { lane } : {}) }) as SessionEvent;
const usage = (context: number, window = 1_000_000, tool = "claude") => ({ type: "agent.usage", tool, input: 1, cached: 1, output: 1, context, window });

/** Sets FRIDAY_COMPACT_AT / FRIDAY_TEAM_COMPACT_AT for one check, and puts them back. */
function withEnv<T>(env: Record<string, string | undefined>, fn: () => T): T {
  const was = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const put = (e: Record<string, string | undefined>) => Object.entries(e).forEach(([k, v]) => (v === undefined ? delete process.env[k] : (process.env[k] = v)));
  put(env);
  try {
    return fn();
  } finally {
    put(was);
  }
}

test("off unless set: Friday never compacts a conversation early by itself, the tool compacts near its own window's end", () => {
  withEnv({ FRIDAY_COMPACT_AT: undefined, FRIDAY_TEAM_COMPACT_AT: undefined }, () => {
    assert.equal(compactAt(1_000_000), Infinity);
    assert.equal(compactAt(1_000_000, true), Infinity, "a teammate's too");
    assert.equal(compactAt(200_000), Infinity, "a small window too");
    // Where Friday compacted before (2026-12-16: a median of 114k on 1M windows), nothing now.
    assert.equal(shouldCompact([ev(1, usage(114_000))], "main", "claude", true), null);
    assert.equal(shouldCompact([ev(1, usage(226_000))], "main", "claude"), null);
    assert.equal(shouldCompact([ev(1, usage(900_000))], "main", "claude"), null);
    assert.equal(shouldCompact([ev(1, usage(430_000, 475_000, "codex"))], "main", "codex"), null);
  });
});

test("set: past the limit, by its own tool, on its own lane, and once until it grows again", () => {
  withEnv({ FRIDAY_COMPACT_AT: "200000", FRIDAY_TEAM_COMPACT_AT: "100000" }, () => {
    assert.equal(compactAt(1_000_000), 200_000);
    assert.equal(compactAt(200_000), 100_000, "a small window: at half of it");
    assert.equal(compactAt(1_000_000, true), 100_000, "a teammate's own setting");
    assert.deepEqual(shouldCompact([ev(1, usage(120_000))], "main", "claude", true), { before: 120_000, window: 1_000_000 }, "a teammate past 100k");
    assert.deepEqual(shouldCompact([ev(1, usage(430_000))], "main", "claude"), { before: 430_000, window: 1_000_000 });
    assert.equal(shouldCompact([ev(1, usage(120_000))], "main", "claude"), null, "under it");
    assert.equal(shouldCompact([ev(1, usage(430_000))], "main", "opencode"), null, "a tool Friday can't compact headless");
    assert.equal(shouldCompact([ev(1, usage(430_000, 1_000_000, "codex"))], "main", "claude"), null, "another tool's size");
    assert.equal(shouldCompact([ev(1, usage(430_000), "l2")], "main", "claude"), null, "another lane's");
    assert.equal(shouldCompact([ev(1, usage(430_000)), ev(2, { type: "context.compacted", tool: "claude", before: 430_000 })], "main", "claude"), null, "already done");
    assert.ok(shouldCompact([ev(1, usage(430_000)), ev(2, { type: "context.compacted", tool: "claude", before: 430_000 }), ev(3, usage(260_000))], "main", "claude"), "grown past it again");
  });
  withEnv({ FRIDAY_COMPACT_AT: "200000", FRIDAY_TEAM_COMPACT_AT: undefined }, () => assert.equal(compactAt(1_000_000, true), 200_000, "a teammate falls back to the general one"));
  withEnv({ FRIDAY_COMPACT_AT: "0" }, () => assert.equal(shouldCompact([ev(1, usage(900_000))], "main", "claude"), null, "turned off"));
});
