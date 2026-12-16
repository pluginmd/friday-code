import assert from "node:assert/strict";
import { test } from "node:test";
import { RETRY_WAITS_MIN, retryAfterError } from "../src/recovery.js";
import { MAIN_LANE, type SessionEvent } from "../src/types.js";

const ANN = { id: "u1", name: "Ann", kind: "human" as const };
const FRIDAY = { id: "friday", name: "Friday", kind: "system" as const };
let seq = 0;
const ev = (body: Record<string, unknown>, actor: SessionEvent["actor"] = FRIDAY): SessionEvent => ({ seq: ++seq, ts: seq * 1000, sid: "s", actor, lane: MAIN_LANE, body }) as unknown as SessionEvent;
const failed = (error = "Error: socket hang up") => ev({ type: "run.ended", outcome: "error", error });

test("one rule for every session: tried again after 2, 10 and 30 minutes for one piece of work, then left", () => {
  const log = [ev({ type: "instruction", text: "Fix the build.", interrupt: false }, ANN)];
  const at: number[] = [];
  for (let i = 0; i < 4; i++) {
    const end = failed();
    log.push(end);
    const r = retryAfterError(log, MAIN_LANE, end, { by: FRIDAY.id, now: 0 });
    if (!r.retry) {
      assert.equal(r.why, "spent");
      break;
    }
    at.push(r.at / 60_000);
    log.push(ev({ type: "resume.scheduled", at: r.at }));
  }
  assert.deepEqual(at, RETRY_WAITS_MIN);
  const fresh = [...log, ev({ type: "instruction", text: "Try again.", interrupt: false }, ANN)];
  const end = failed();
  assert.equal(retryAfterError([...fresh, end], MAIN_LANE, end, { by: FRIDAY.id }).retry, true, "a person's new message is new work");
});

test("never a lane the person stopped, a flagged turn, a usage limit or a tool that isn't signed in", () => {
  const ask = ev({ type: "instruction", text: "Go.", interrupt: false }, ANN);
  const stop = ev({ type: "instruction", text: "Stop, hold until I say.", interrupt: false }, ANN);
  const end = failed();
  const held = retryAfterError([ask, stop, end], MAIN_LANE, end, { by: FRIDAY.id });
  assert.deepEqual(held, { retry: false, why: "held" });
  for (const [error, why] of [
    ["API Error: Opus 5.5's safeguards flagged this session. Details: [cyber]", "flagged"],
    ["Claude AI usage limit reached|1999999999", "limit"],
    ["Not logged in · Please run /login", "signed-out"],
  ] as const) {
    const e = failed(error);
    const r = retryAfterError([ask, e], MAIN_LANE, e, { by: FRIDAY.id });
    assert.equal(r.retry ? "retry" : r.why, why, error);
  }
});
