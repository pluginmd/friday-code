// An offline coding tool of mine, brought back by the page by itself (Arun, 2026-12-12: "fix the coding tools disconnecting, when
// away from a thread.... like on load it should be auto connected"): nothing shows while a start is on its way, "Connecting" once
// it takes a while, and the notice with Reconnect only once the tries by itself are over.
import assert from "node:assert/strict";
import test from "node:test";
import { CONNECT_QUIET_MS, CONNECT_RETRIES_MS, connectDone, connectFailed, connectView, connecting, laneConnect, retryDue } from "../src/client/lane-connect.js";

test("a first start is due at once; nothing shows for the quiet wait, then Connecting", () => {
  assert.equal(retryDue(undefined), true);
  connecting("s1", "main");
  const c = laneConnect("s1", "main")!;
  assert.equal(c.phase, "connecting");
  assert.equal(retryDue(c), false, "not while one is on its way");
  assert.equal(connectView(c, c.at + 100), "none");
  assert.equal(connectView(c, c.at + CONNECT_QUIET_MS + 1), "connecting");
  connectDone("s1", "main");
  assert.equal(laneConnect("s1", "main"), undefined);
});

test("a failed start is tried again after its wait, and only after the last try does the notice show Reconnect", () => {
  const tries = CONNECT_RETRIES_MS.length;
  for (let i = 1; i <= tries; i++) {
    connecting("s2", "main");
    connectFailed("s2", "main", "There's no folder at /gone");
    const c = laneConnect("s2", "main")!;
    assert.equal(c.tries, i);
    if (i < tries) {
      assert.equal(connectView(c, c.at), "connecting", `try ${i}: still trying, so not the offline notice`);
      assert.equal(retryDue(c, c.at), false, "not before its wait");
      assert.equal(retryDue(c, c.at + CONNECT_RETRIES_MS[i]!), true, "due after it");
    } else {
      assert.equal(connectView(c, c.at), "failed");
      assert.equal(retryDue(c, c.at + 3_600_000), false, "no more tries by itself");
      assert.equal(c.phase === "failed" && c.why, "There's no folder at /gone");
    }
  }
  connectDone("s2", "main");
});
